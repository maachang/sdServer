/**
 * Transformers.js 常駐型・動的切り替え対応 プロンプト翻訳モジュール
 */
const fs = require('node:fs');
const path = require('node:path');

// モデル系統プロファイル（lib/modelProfiles.js）。$loadLib が使えない環境では相対 require
const modelProfiles = (typeof $loadLib !== 'undefined') ? $loadLib('modelProfiles.js') : require('./modelProfiles.js');

let activeModelId = null;
let currentPipe = null;
let loadPromise = null;

// モデルダウンロード/ロードの進捗状況
const currentLoadProgress = {
    modelId: null,
    status: 'idle', // 'idle' | 'downloading' | 'loading' | 'ready' | 'error'
    file: '',
    progress: 0,
    loaded: 0,
    total: 0,
    message: '',
    updatedAt: Date.now()
};

function safeParseJson(str) {
    if (!str) return null;
    try {
        const clean = str
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*/g, '');
        return JSON.parse(clean);
    } catch (e) {
        try {
            const maachangHome = process.env.MAACHANG_HOME || path.resolve(__dirname, '../../maachang');
            const context = require(path.join(maachangHome, 'src', 'context.js'));
            return context.parseJson(str);
        } catch (err) {
            return null;
        }
    }
}

function loadConf(confName) {
    if (typeof $loadConf !== 'undefined') {
        const loaded = $loadConf(confName);
        if (loaded) return loaded;
    }
    try {
        const localPath = path.join(process.cwd(), 'conf', `${confName}.local.json`);
        const confPath = path.join(process.cwd(), 'conf', `${confName}.json`);
        if (fs.existsSync(localPath)) {
            return safeParseJson(fs.readFileSync(localPath, 'utf8'));
        }
        if (fs.existsSync(confPath)) {
            return safeParseJson(fs.readFileSync(confPath, 'utf8'));
        }
    } catch (e) {}
    return null;
}


function getLlmConf() {
    const localConf = loadConf("localLlm");
    if (localConf && (localConf.models || localConf.activeModel || localConf.provider || localConf.external || localConf.openai)) {
        return localConf;
    }
    const sdConf = loadConf("sdServer");
    return sdConf?.llm || {};
}

function saveLlmConf(data) {
    saveConf("localLlm", data);
}

function saveConf(confName, data) {
    try {
        const confPath = path.join(process.cwd(), 'conf', `${confName}.json`);
        fs.writeFileSync(confPath, JSON.stringify(data, null, 2), 'utf8');
        return true;
    } catch (e) {
        console.error('[translator] Failed to save config:', e);
        return false;
    }
}

// キャッシュベースディレクトリの取得
function getCacheBaseDir() {
    return path.join(process.cwd(), 'node_modules', '@huggingface', 'transformers', '.cache');
}

// モデルのキャッシュディレクトリパス取得
function getModelCachePath(modelId) {
    if (!modelId) return null;
    const cacheBase = getCacheBaseDir();
    return path.join(cacheBase, ...modelId.split('/'));
}

// ディレクトリサイズを再帰的に計算 (bytes)
function getDirSizeBytes(dirPath) {
    if (!fs.existsSync(dirPath)) return 0;
    let total = 0;
    try {
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const entry of entries) {
            const fullPath = path.join(dirPath, entry.name);
            if (entry.isDirectory()) {
                total += getDirSizeBytes(fullPath);
            } else if (entry.isFile()) {
                const stat = fs.statSync(fullPath);
                total += stat.size;
            }
        }
    } catch (e) {}
    return total;
}

// バイト数を読みやすい単位にフォーマット
function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// 日本語文字（ひらがな、カタカナ、漢字等）を含むか判定
function containsJapanese(text) {
    if (!text || typeof text !== 'string') return false;
    return /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FAF]/.test(text);
}

// ローカルにキャッシュ（モデル本体 ONNX ファイル）が存在するか判定 & 容量取得
function getModelCacheInfo(modelId) {
    const modelPath = getModelCachePath(modelId);
    if (!modelPath || !fs.existsSync(modelPath)) {
        return { isCached: false, sizeBytes: 0, sizeFormatted: '0 B' };
    }

    const onnxDir = path.join(modelPath, 'onnx');
    let hasFiles = false;
    if (fs.existsSync(onnxDir)) {
        const files = fs.readdirSync(onnxDir);
        if (files.length > 0) hasFiles = true;
    }
    if (!hasFiles) {
        const rootFiles = fs.readdirSync(modelPath);
        hasFiles = rootFiles.some(f => f.endsWith('.onnx') || f.endsWith('.json'));
    }

    if (!hasFiles) {
        return { isCached: false, sizeBytes: 0, sizeFormatted: '0 B' };
    }

    const sizeBytes = getDirSizeBytes(modelPath);
    return {
        isCached: true,
        sizeBytes: sizeBytes,
        sizeFormatted: formatBytes(sizeBytes)
    };
}

function isModelCached(modelId) {
    return getModelCacheInfo(modelId).isCached;
}

// ディスク上の全キャッシュ済みモデルをスキャン
function scanAllCachedModels() {
    const cacheBase = getCacheBaseDir();
    if (!fs.existsSync(cacheBase)) return [];

    const cachedList = [];
    try {
        const owners = fs.readdirSync(cacheBase, { withFileTypes: true });
        for (const owner of owners) {
            if (!owner.isDirectory()) continue;
            const ownerPath = path.join(cacheBase, owner.name);
            const modelDirs = fs.readdirSync(ownerPath, { withFileTypes: true });
            for (const mDir of modelDirs) {
                if (!mDir.isDirectory()) continue;
                const modelId = `${owner.name}/${mDir.name}`;
                const cacheInfo = getModelCacheInfo(modelId);
                if (cacheInfo.isCached) {
                    cachedList.push({
                        id: modelId,
                        sizeBytes: cacheInfo.sizeBytes,
                        sizeFormatted: cacheInfo.sizeFormatted
                    });
                }
            }
        }
    } catch (e) {}
    return cachedList;
}

// モデルキャッシュ（ディスク上の実体ファイル）の削除
function deleteModelCache(modelId) {
    if (!modelId) return false;

    // 現在メモリに常駐中のモデルであればアンロード
    if (activeModelId === modelId) {
        currentPipe = null;
        activeModelId = null;
        currentLoadProgress.status = 'idle';
        currentLoadProgress.message = '';
        currentLoadProgress.modelId = null;
    }

    const modelPath = getModelCachePath(modelId);
    if (modelPath && fs.existsSync(modelPath)) {
        try {
            fs.rmSync(modelPath, { recursive: true, force: true });
            
            // 親ディレクトリが空なら削除
            const parentDir = path.dirname(modelPath);
            if (fs.existsSync(parentDir)) {
                const remaining = fs.readdirSync(parentDir);
                if (remaining.length === 0) {
                    fs.rmdirSync(parentDir);
                }
            }
            console.log(`[translator] Model cache deleted: ${modelId}`);
            return true;
        } catch (e) {
            console.error(`[translator] Failed to delete cache for ${modelId}:`, e);
            throw e;
        }
    }
    return false;
}

/**
 * モデルパイプラインのロード / 切り替え
 * @param {string} [targetModelId] 
 */
async function getPipeline(targetModelId) {
    const conf = getLlmConf();
    const defaultModelId = conf.activeModel || 'onnx-community/Qwen2.5-1.5B-Instruct';
    const modelId = targetModelId || activeModelId || defaultModelId;

    if (currentPipe && activeModelId === modelId) {
        return currentPipe;
    }

    if (loadPromise && activeModelId === modelId) {
        return loadPromise;
    }

    activeModelId = modelId;
    currentLoadProgress.modelId = modelId;
    currentLoadProgress.status = 'downloading';
    currentLoadProgress.progress = 0;
    currentLoadProgress.file = '初期化中...';
    currentLoadProgress.message = `[${modelId}] を準備しています...`;
    currentLoadProgress.updatedAt = Date.now();

    loadPromise = (async () => {
        console.log(`[translator] Loading Transformers.js model: ${modelId}...`);
        const { pipeline } = await import('@huggingface/transformers');
        
        const modelsList = conf.models || [];
        const modelDef = modelsList.find(m => m.id === modelId) || {};
        const dtype = modelDef.dtype || 'q4';
        const task = modelDef.task || 'text-generation';

        const pipe = await pipeline(task, modelId, {
            dtype: dtype,
            progress_callback: (p) => {
                currentLoadProgress.updatedAt = Date.now();
                if (p.status === 'initiate') {
                    currentLoadProgress.status = 'downloading';
                    currentLoadProgress.file = p.file || '';
                    currentLoadProgress.message = `ダウンロード開始: ${p.file || ''}`;
                } else if (p.status === 'progress') {
                    currentLoadProgress.status = 'downloading';
                    currentLoadProgress.file = p.file || '';
                    currentLoadProgress.progress = Math.round(p.progress || 0);
                    currentLoadProgress.loaded = p.loaded || 0;
                    currentLoadProgress.total = p.total || 0;
                    currentLoadProgress.message = `${p.file || ''} をダウンロード中 (${Math.round(p.progress || 0)}%)`;
                } else if (p.status === 'done') {
                    currentLoadProgress.message = `完了: ${p.file || ''}`;
                } else if (p.status === 'ready') {
                    currentLoadProgress.status = 'loading';
                    currentLoadProgress.message = 'ONNX ランタイムにモデルをロード中...';
                }
            }
        });

        currentPipe = pipe;
        activeModelId = modelId;
        currentLoadProgress.status = 'ready';
        currentLoadProgress.progress = 100;
        currentLoadProgress.message = `モデル [${modelId}] の常駐化が完了しました`;
        currentLoadProgress.updatedAt = Date.now();
        console.log(`[translator] Model [${modelId}] loaded into memory and resident.`);
        return pipe;
    })();

    try {
        const pipe = await loadPromise;
        return pipe;
    } catch (err) {
        activeModelId = null;
        currentPipe = null;
        currentLoadProgress.status = 'error';
        currentLoadProgress.message = `ロードエラー: ${err.message}`;
        currentLoadProgress.updatedAt = Date.now();
        throw err;
    } finally {
        loadPromise = null;
    }
}

module.exports = {
    containsJapanese,
    isModelCached,
    getModelCacheInfo,
    scanAllCachedModels,
    deleteModelCache,

    /**
     * 現在のダウンロード/ロード進捗の取得
     */
    getLoadProgress() {
        return {
            ...currentLoadProgress,
            activeModelId: activeModelId
        };
    },

    /**
     * 現在の設定およびモデル一覧・状態の取得
     */
    getModelsStatus() {
        const conf = getLlmConf();
        const provider = conf.provider || 'local';
        const configuredModel = conf.activeModel || 'onnx-community/Qwen2.5-1.5B-Instruct';
        
        const models = (conf.models || []).map(m => {
            const isLoaded = activeModelId === m.id && currentPipe !== null;
            const isConfigured = configuredModel === m.id;
            const cacheInfo = getModelCacheInfo(m.id);

            return {
                ...m,
                isLoaded: isLoaded,
                isConfigured: isConfigured,
                isCached: cacheInfo.isCached,
                cacheSize: cacheInfo.sizeFormatted,
                cacheBytes: cacheInfo.sizeBytes,
                isActive: (provider === 'local') && (isLoaded || (activeModelId === null && isConfigured))
            };
        });

        // 設定一覧に含まれていないディスク上の孤立キャッシュモデルを検出
        const allCached = scanAllCachedModels();
        const orphanCaches = allCached.filter(c => !models.some(m => m.id === c.id));

        return {
            provider: provider,
            activeModel: activeModelId || configuredModel,
            isLoaded: currentPipe !== null,
            loadProgress: currentLoadProgress,
            models: models,
            orphanCaches: orphanCaches,
            external: {
                endpoint: conf.external?.endpoint || 'http://localhost:8080/v1',
                model: conf.external?.model || 'default',
                apiKey: conf.external?.apiKey || '',
                disableThinking: !!conf.external?.disableThinking
            },
            openai: {
                apiKey: conf.openai?.apiKey || '',
                model: conf.openai?.model || 'gpt-4o-mini'
            }
        };
    },

    /**
     * LLM プロバイダーの切り替え (local | external | openai)
     */
    switchProvider(provider) {
        const conf = getLlmConf();
        if (!['local', 'external', 'openai'].includes(provider)) {
            throw new Error(`無効なプロバイダーです: ${provider}`);
        }
        conf.provider = provider;
        saveLlmConf(conf);
        return this.getModelsStatus();
    },

    /**
     * 外部LLMサーバー設定の保存
     */
    saveExternalConfig(settings = {}) {
        const conf = getLlmConf();
        const prevExternal = conf.external || {};
        conf.external = {
            endpoint: (settings.endpoint || 'http://localhost:8080/v1').trim(),
            model: (settings.model || 'default').trim(),
            apiKey: (settings.apiKey || '').trim(),
            // 思考(thinking)モードを無効にするか。画面等から指定が無い場合は既存の設定を維持する
            disableThinking: settings.disableThinking !== undefined ? !!settings.disableThinking : !!prevExternal.disableThinking
        };
        // temperature / seed は画面に項目が無いため、設定ファイルの値をそのまま維持する（画面から保存し直しても消えないように）
        if (typeof prevExternal.temperature === 'number') conf.external.temperature = prevExternal.temperature;
        if (Number.isInteger(prevExternal.seed)) conf.external.seed = prevExternal.seed;
        saveLlmConf(conf);
        return this.getModelsStatus();
    },

    /**
     * OpenAI 設定の保存
     */
    saveOpenAIConfig(settings = {}) {
        const conf = getLlmConf();
        conf.openai = {
            apiKey: (settings.apiKey || '').trim(),
            model: (settings.model || 'gpt-4o-mini').trim()
        };
        saveLlmConf(conf);
        return this.getModelsStatus();
    },

    /**
     * 接続テスト (external / openai)
     */
    async testConnection(params = {}) {
        const provider = params.provider || 'external';
        const messages = [
            { role: 'system', content: 'You are a translation assistant.' },
            { role: 'user', content: 'Translate to English: 魔法の剣' }
        ];

        if (provider === 'external') {
            const endpoint = (params.endpoint || 'http://localhost:8080/v1').trim().replace(/\/$/, '');
            const url = endpoint.endsWith('/chat/completions') ? endpoint : `${endpoint}/chat/completions`;
            const headers = { 'Content-Type': 'application/json' };
            if (params.apiKey) headers['Authorization'] = `Bearer ${params.apiKey.trim()}`;

            try {
                const res = await fetch(url, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        model: params.model || 'default',
                        messages,
                        max_tokens: 32,
                        temperature: 0.1
                    }),
                    signal: AbortSignal.timeout(15000)
                });

                if (!res.ok) {
                    const errText = await res.text();
                    return { success: false, error: `外部サーバーエラー (${res.status}): ${errText.slice(0, 200)}` };
                }

                const json = await res.json();
                const reply = json.choices?.[0]?.message?.content || JSON.stringify(json);
                return { success: true, reply: reply.trim(), message: '外部LLMサーバーへの接続と応答に成功しました！' };
            } catch (err) {
                return { success: false, error: `接続失敗: ${err.message}` };
            }
        } else if (provider === 'openai') {
            const apiKey = (params.apiKey || getLlmConf()?.openai?.apiKey || '').trim();
            if (!apiKey) {
                return { success: false, error: 'OpenAI APIキーが入力されていません' };
            }

            try {
                const res = await fetch('https://api.openai.com/v1/chat/completions', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${apiKey}`
                    },
                    body: JSON.stringify({
                        model: params.model || 'gpt-4o-mini',
                        messages,
                        max_tokens: 32,
                        temperature: 0.1
                    }),
                    signal: AbortSignal.timeout(15000)
                });

                if (!res.ok) {
                    const errText = await res.text();
                    return { success: false, error: `OpenAI APIエラー (${res.status}): ${errText.slice(0, 200)}` };
                }

                const json = await res.json();
                const reply = json.choices?.[0]?.message?.content || '';
                return { success: true, reply: reply.trim(), message: 'OpenAI APIへの接続と応答に成功しました！' };
            } catch (err) {
                return { success: false, error: `接続失敗: ${err.message}` };
            }
        }

        return { success: false, error: '無効なプロバイダーです' };
    },

    /**
     * リモートサーバー（外部LLMルーター / OpenAI）からモデル一覧を取得
     */
    async fetchRemoteModels(params = {}) {
        const provider = params.provider || 'external';

        if (provider === 'external') {
            const conf = getLlmConf();
            let endpoint = (params.endpoint || conf.external?.endpoint || 'http://localhost:8080/v1').trim();
            const apiKey = (params.apiKey !== undefined ? params.apiKey : (conf.external?.apiKey || '')).trim();

            if (!endpoint) {
                return { success: false, error: 'エンドポイントURLが指定されていません' };
            }

            endpoint = endpoint.replace(/\/chat\/completions\/?$/, '').replace(/\/+$/, '');

            // /v1/models または /models
            let modelsUrl = `${endpoint}/models`;
            if (!endpoint.endsWith('/v1') && !endpoint.includes('/v1/')) {
                modelsUrl = `${endpoint}/v1/models`;
            }

            const headers = { 'Accept': 'application/json' };
            if (apiKey) {
                headers['Authorization'] = `Bearer ${apiKey}`;
            }

            try {
                let res = await fetch(modelsUrl, {
                    method: 'GET',
                    headers,
                    signal: AbortSignal.timeout(10000)
                });

                if (!res.ok && modelsUrl.includes('/v1/models')) {
                    const fallbackUrl = `${endpoint}/models`;
                    try {
                        const fallbackRes = await fetch(fallbackUrl, {
                            method: 'GET',
                            headers,
                            signal: AbortSignal.timeout(10000)
                        });
                        if (fallbackRes.ok) {
                            res = fallbackRes;
                        }
                    } catch (e) {}
                }

                if (!res.ok) {
                    const errText = await res.text();
                    return { success: false, error: `モデル一覧の取得に失敗しました (${res.status}): ${errText.slice(0, 200)}` };
                }

                const json = await res.json();
                let modelList = [];

                if (Array.isArray(json.data)) {
                    modelList = json.data.map(m => (typeof m === 'string' ? m : (m.id || m.name || '')));
                } else if (Array.isArray(json.models)) {
                    modelList = json.models.map(m => (typeof m === 'string' ? m : (m.name || m.model || m.id || '')));
                } else if (Array.isArray(json)) {
                    modelList = json.map(m => (typeof m === 'string' ? m : (m.id || m.name || '')));
                }

                modelList = [...new Set(modelList.filter(Boolean))];

                if (modelList.length === 0) {
                    return { success: false, error: 'サーバーからモデルが見つかりませんでした' };
                }

                return {
                    success: true,
                    models: modelList,
                    message: `${modelList.length} 件のモデルを取得しました`
                };
            } catch (err) {
                return { success: false, error: `接続エラー: ${err.message}` };
            }
        } else if (provider === 'openai') {
            const conf = getLlmConf();
            const apiKey = (params.apiKey !== undefined ? params.apiKey : (conf.openai?.apiKey || '')).trim();

            if (!apiKey) {
                return { success: false, error: 'OpenAI APIキーを入力してください' };
            }

            try {
                const res = await fetch('https://api.openai.com/v1/models', {
                    method: 'GET',
                    headers: {
                        'Authorization': `Bearer ${apiKey}`,
                        'Accept': 'application/json'
                    },
                    signal: AbortSignal.timeout(15000)
                });

                if (!res.ok) {
                    const errText = await res.text();
                    return { success: false, error: `OpenAI APIエラー (${res.status}): ${errText.slice(0, 200)}` };
                }

                const json = await res.json();
                let modelList = [];

                if (Array.isArray(json.data)) {
                    const allIds = json.data.map(m => m.id).filter(Boolean);
                    const priorityPrefixes = ['gpt-4o', 'gpt-4', 'o1', 'o3', 'chatgpt', 'gpt-3.5'];
                    const chatModels = allIds.filter(id => priorityPrefixes.some(p => id.startsWith(p)));
                    const otherModels = allIds.filter(id => !priorityPrefixes.some(p => id.startsWith(p)));

                    chatModels.sort();
                    otherModels.sort();
                    modelList = [...chatModels, ...otherModels];
                }

                if (modelList.length === 0) {
                    return { success: false, error: 'モデルが見つかりませんでした' };
                }

                return {
                    success: true,
                    models: modelList,
                    message: `${modelList.length} 件のモデルを取得しました`
                };
            } catch (err) {
                return { success: false, error: `OpenAI 接続エラー: ${err.message}` };
            }
        }

        return { success: false, error: '無効なプロバイダーです' };
    },

    /**
     * アクティブモデルの切り替え / ロード (ローカルLLM)
     */
    async switchModel(modelId) {
        const conf = getLlmConf();
        
        let modelDef = (conf.models || []).find(m => m.id === modelId);
        if (!modelDef) {
            modelDef = {
                id: modelId,
                name: modelId.split('/').pop(),
                description: 'カスタム追加モデル',
                dtype: 'q4',
                task: 'text-generation'
            };
            if (!conf.models) conf.models = [];
            conf.models.push(modelDef);
        }

        // ロード実行
        await getPipeline(modelId);

        // ロード成功後に設定を保存（プロバイダーも local にセット）
        conf.activeModel = modelId;
        conf.provider = 'local';
        saveLlmConf(conf);

        return this.getModelsStatus();
    },

    /**
     * 新規モデルの登録（設定保存）
     */
    addModel(modelInfo) {
        const conf = getLlmConf();
        if (!conf.models) conf.models = [];

        const existingIdx = conf.models.findIndex(m => m.id === modelInfo.id);
        const item = {
            id: modelInfo.id.trim(),
            name: modelInfo.name ? modelInfo.name.trim() : modelInfo.id.split('/').pop(),
            description: modelInfo.description ? modelInfo.description.trim() : '',
            dtype: modelInfo.dtype || 'q4',
            task: modelInfo.task || 'text-generation'
        };

        if (existingIdx >= 0) {
            conf.models[existingIdx] = item;
        } else {
            conf.models.push(item);
        }

        saveLlmConf(conf);
        return this.getModelsStatus();
    },

    /**
     * モデルの削除（設定から削除、オプションでキャッシュも削除）
     * @param {string} modelId 
     * @param {boolean} [deleteCache=false]
     */
    deleteModel(modelId, deleteCache = false) {
        const conf = getLlmConf();
        if (!conf.models) return this.getModelsStatus();

        if (deleteCache) {
            deleteModelCache(modelId);
        }

        conf.models = conf.models.filter(m => m.id !== modelId);
        if (conf.activeModel === modelId) {
            conf.activeModel = conf.models[0]?.id || 'onnx-community/Qwen2.5-1.5B-Instruct';
        }
        saveLlmConf(conf);
        return this.getModelsStatus();
    },

    /**
     * 共通 LLM 呼び出し実行部 (ローカル ONNX / 外部サーバー / OpenAI)
     * @param {Array<{role: string, content: string}>} messages
     * @param {object} options
     * @returns {Promise<string>}
     */
    async runChatCompletion(messages, options = {}) {
        const conf = getLlmConf();
        const provider = conf.provider || 'local';

        if (provider === 'external') {
            const ext = conf.external || {};
            const endpoint = (ext.endpoint || 'http://localhost:8080/v1').trim().replace(/\/$/, '');
            const url = endpoint.endsWith('/chat/completions') ? endpoint : `${endpoint}/chat/completions`;
            const headers = { 'Content-Type': 'application/json' };
            if (ext.apiKey) headers['Authorization'] = `Bearer ${ext.apiKey.trim()}`;

            // 温度は、外部LLM設定の temperature があればそれを優先する（出力のばらつきを減らす試験・運用用。未指定なら従来どおり呼び出し側の指定）
            const extTemperature = typeof ext.temperature === 'number' ? ext.temperature : undefined;
            const reqBody = {
                model: ext.model || 'default',
                messages: messages,
                temperature: extTemperature !== undefined ? extTemperature : (options.temperature !== undefined ? options.temperature : 0.1),
                max_tokens: options.max_tokens || 256
            };
            // seed は llama.cpp のリクエスト単位の指定。外部LLM設定の seed があれば付ける（未指定ならサーバー任せ）
            if (Number.isInteger(ext.seed)) {
                reqBody.seed = ext.seed;
            }
            // 思考(thinking)モードを持つモデル（Qwen3 系以降など）は、思考が max_tokens を使い切って本文が空・途切れになるため、
            // llama.cpp のリクエスト単位の指定で無効にできるようにする（外部LLM設定の disableThinking）
            if (ext.disableThinking) {
                reqBody.chat_template_kwargs = { enable_thinking: false };
            }

            const res = await fetch(url, {
                method: 'POST',
                headers,
                body: JSON.stringify(reqBody),
                signal: AbortSignal.timeout(60000)
            });

            if (!res.ok) {
                const errText = await res.text();
                throw new Error(`外部LLMサーバーエラー (${res.status}): ${errText.slice(0, 200)}`);
            }
            const json = await res.json();
            const choice = json.choices?.[0];
            const content = choice?.message?.content || '';
            // 思考がトークン上限を使い切って本文が空のときは、原因が分かるエラーにする（空文字だと原因不明の失敗になる）
            if (!content && choice?.message?.reasoning_content && choice?.finish_reason === 'length') {
                throw new Error('外部LLMの出力がトークン上限に達し、本文が空です（思考モードが有効な可能性があります。LLM設定の外部サーバーで「思考モードを無効にする」を有効にしてください）');
            }
            return content;

        } else if (provider === 'openai') {
            const oai = conf.openai || {};
            if (!oai.apiKey) {
                throw new Error('OpenAI APIキーが設定されていません。LLM設定画面から入力してください。');
            }
            const headers = {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${oai.apiKey.trim()}`
            };

            const res = await fetch('https://api.openai.com/v1/chat/completions', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    model: oai.model || 'gpt-4o-mini',
                    messages: messages,
                    temperature: options.temperature !== undefined ? options.temperature : 0.1,
                    max_tokens: options.max_tokens || 256
                }),
                signal: AbortSignal.timeout(60000)
            });

            if (!res.ok) {
                const errText = await res.text();
                throw new Error(`OpenAI APIエラー (${res.status}): ${errText.slice(0, 200)}`);
            }
            const json = await res.json();
            return json.choices?.[0]?.message?.content || '';

        } else {
            // local (Transformers.js ONNX)
            const pipe = await getPipeline();
            const output = await pipe(messages, {
                max_new_tokens: options.max_tokens || 160,
                do_sample: false
            });

            if (output && output[0] && output[0].generated_text) {
                const generated = output[0].generated_text;
                if (Array.isArray(generated)) {
                    return generated[generated.length - 1]?.content || '';
                } else if (typeof generated === 'string') {
                    return generated;
                }
            }
            return '';
        }
    },

    /**
     * 日本語プロンプトを忠実に英語に翻訳・変換 (推論OFF: do_sample=false)
     * @param {string} text
     * @returns {Promise<string>}
     */
    async translateJaToEn(text) {
        if (!text || typeof text !== 'string' || !text.trim()) {
            return '';
        }

        if (!containsJapanese(text)) {
            return text;
        }

        try {
            const systemPrompt = `You are an accurate translator from Japanese to English for image generation prompts.
Translate the user's Japanese prompt into direct, faithful English.
Do NOT invent extra details, styles, colors, cushions, clothes, or stories that were not in the input.
If the user asks politely like "〜を作成して" or "〜を描いて" (please create / make / draw), just extract and translate the target subject.

Examples:
Input: かわいい猫
Output: cute cat

Input: 熊の画像を作成して
Output: a bear

Input: 桜並木を歩く女子高生、春の日差し
Output: a high school girl walking along cherry blossom trees, spring sunlight

Input: サイバーパンクな都市の夜、ネオン
Output: cyberpunk city at night, neon lights`;

            const messages = [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: text.trim() }
            ];

            const reply = await this.runChatCompletion(messages, { max_tokens: 64, temperature: 0.1 });
            if (reply) {
                let cleanResult = reply.trim()
                    .replace(/^["']|["']$/g, '')
                    .replace(/^(Output:\s*|Translation:\s*|Here is the translation:\s*)/i, '');
                return cleanResult || text;
            }
            return text;
        } catch (e) {
            console.error('[translator] Translation error:', e);
            return text;
        }
    },

    /**
     * プロンプトから画像タイトル（日本語・20文字以内）を AI で生成
     * @param {string} prompt 画像のプロンプト（日本語または英語）
     * @returns {Promise<string>} タイトル（生成失敗時は空文字）
     */
    async generateTitle(prompt) {
        if (!prompt || typeof prompt !== 'string' || !prompt.trim()) return '';
        const MAX_LEN = 20;
        try {
            const systemPrompt = `あなたは画像に付けるタイトルを考える係です。
与えられた画像生成プロンプトの内容を見て、画像の内容を端的に表す日本語のタイトルを1つだけ出力してください。
- 20文字以内の名詞句にする（例: 桜並木を歩く少女）
- 品質タグ（masterpiece, best quality 等）や画風指定は無視し、被写体と場面を表す
- 説明・記号・括弧・引用符・改行は付けず、タイトルのみを出力する

例:
入力: a cute cat sleeping on a sofa, masterpiece, best quality
出力: ソファで眠る猫

入力: cyberpunk city at night, neon lights, rain
出力: 雨に濡れるネオンの夜街`;
            const messages = [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: prompt.trim().slice(0, 800) }
            ];
            const reply = await this.runChatCompletion(messages, { max_tokens: 48, temperature: 0.2 });
            if (!reply) return '';
            let t = reply.trim().split(/\r?\n/)[0]
                .replace(/^(出力|タイトル|Output|Title)\s*[:：]\s*/i, '')
                .replace(/^["'「『“（(\[]+|["'」』”）)\]。]+$/g, '')
                .trim();
            return Array.from(t).slice(0, MAX_LEN).join('');
        } catch (e) {
            console.error('[translator] generateTitle error:', e);
            return '';
        }
    },

    /**
     * 日本語または英語のプロンプトから Stable Diffusion 向けに最適化されたプロンプトとネガティブプロンプトを生成 (AIアシスト)
     * @param {string} text ユーザー入力プロンプト
     * @param {string} [currentNegative] 既存のネガティブプロンプト
    /**
     * テーマ情報の取得
     */
    getThemeConfig(themeId) {
        if (!themeId || themeId === 'none') return null;
        try {
            const sdConf = loadConf("sdServer");
            const themes = sdConf?.options?.themes || [];
            const found = themes.find(t => t.id === themeId);
            if (found) return found;
        } catch (e) {}

        const defaultThemes = {
            'cute': {
                id: 'cute',
                name: 'かわいい (Kawaii / Pop)',
                promptPrefix: 'kawaii, adorable, cute, ',
                promptSuffix: ', pastel color palette, soft lighting, charming, delightful',
                negativePrompt: 'dark, scary, sinister, terrifying, ugly'
            },
            'anime': {
                id: 'anime',
                name: 'アニメ・イラスト (Anime Art)',
                promptPrefix: 'anime style, key visual, ',
                promptSuffix: ', cel shading, vibrant colors, detailed anime illustration, expressive',
                negativePrompt: 'photorealistic, 3d render, low quality anime'
            },
            'photorealistic': {
                id: 'photorealistic',
                name: '実写・フォトリアル (Photorealistic)',
                promptPrefix: 'photorealistic, professional photo, ',
                promptSuffix: ', 8k resolution, raw photo, dslr, natural skin texture, realistic lighting, highly detailed',
                negativePrompt: 'anime, illustration, cartoon, 3d render, drawing, painting'
            },
            'dark_fantasy': {
                id: 'dark_fantasy',
                name: 'ダークファンタジー (Dark Fantasy)',
                promptPrefix: 'dark fantasy art, gothic atmosphere, ',
                promptSuffix: ', moody dramatic lighting, ominous mist, ethereal glow, intricate ornate details, epic cinematic composition',
                negativePrompt: 'cheerful, sunny, bright pastel, cartoonish'
            },
            'cyberpunk': {
                id: 'cyberpunk',
                name: 'サイバーパンク・近未来 (Cyberpunk)',
                promptPrefix: 'cyberpunk style, futuristic, ',
                promptSuffix: ', vibrant glowing neon lights, holographic details, high-tech aesthetic, night atmospheric illumination',
                negativePrompt: 'rustic, medieval, vintage, pastel'
            },
            'watercolor': {
                id: 'watercolor',
                name: '水彩画・手描き風 (Watercolor)',
                promptPrefix: 'watercolor painting, painterly, ',
                promptSuffix: ', soft brush strokes, watercolor bleeding effect, paper texture, elegant artistic illustration',
                negativePrompt: 'photorealistic, hard lines, digital 3d, glossy'
            },
            'retro_90s': {
                id: 'retro_90s',
                name: '90年代レトロアニメ (90s Anime)',
                promptPrefix: '90s anime style, retro vintage anime, ',
                promptSuffix: ', classic anime aesthetic, retro color grading, slight film grain, nostalgic cel animation',
                negativePrompt: 'modern cgi, 3d, photorealistic, 4k digital'
            },
            'isometric_3d': {
                id: 'isometric_3d',
                name: '3Dミニチュア (3D Isometric)',
                promptPrefix: 'isometric 3D, cute 3D render, miniature diorama, ',
                promptSuffix: ', tilt-shift photography, soft ambient lighting, octane render, stylized 3d, clean smooth edges',
                negativePrompt: '2d drawing, sketch, photorealistic human, flat'
            },
            'cinematic': {
                id: 'cinematic',
                name: '映画・シネマティック (Cinematic)',
                promptPrefix: 'cinematic film still, movie scene, ',
                promptSuffix: ', anamorphic lens flare, dramatic chiaroscuro lighting, depth of field, atmospheric, blockbuster production quality',
                negativePrompt: 'amateur photo, snapshot, cartoon, flat lighting'
            },
            'pixel_art': {
                id: 'pixel_art',
                name: 'ドット絵 (Pixel Art)',
                promptPrefix: 'pixel art, 16-bit, retro game art, ',
                promptSuffix: ', clean pixel details, nostalgic color palette, detailed sprite work',
                negativePrompt: 'smooth gradients, blur, vector, photorealistic, 3d render'
            },
            'steampunk': {
                id: 'steampunk',
                name: 'スチームパンク (Steampunk)',
                promptPrefix: 'steampunk style, Victorian retro-futurism, ',
                promptSuffix: ', brass gears, copper clockwork, steam and smoke, intricate mechanical details, warm vintage lighting',
                negativePrompt: 'modern plastic, neon cyberpunk, digital flat'
            }
        };

        return defaultThemes[themeId] || null;
    },

    /**
     * クリーン出力: 落ち影・特殊効果系の語（タグ単位で判定）
     * 例: shadow, cel shading, dramatic/volumetric 等の強い照明, mist, fog, glow, lens flare, bokeh, depth of field, particles 等
     * ※ 被写体自身の陰影・立体感（筋肉の凹凸等）を保つため、素の shading / lighting は除外対象にしない
     */
    CLEAN_EFFECT_PATTERN: /shadow|cel shading|(dramatic|volumetric|cinematic|chiaroscuro|moody) lighting|chiaroscuro|volumetric|sunlight|sunshine|rim light|backlight|light ray|god ray|glow|aura|bloom|flare|mist|fog|haze|smoke|steam|bokeh|depth of field|tilt-shift|atmospher|particle|sparkle|glitter|holographic|reflection|film grain|color grading|bleeding effect/i,

    /**
     * クリーン出力: 背景の色・種類を示すタグ（白背景の指定と競合するため AI 生成結果から除外）
     */
    CLEAN_BACKGROUND_PATTERN: /background|backdrop/i,

    /**
     * クリーン出力: 環境・雰囲気を示す語（自然言語型の AI 生成文から、該当する節・句を除外する）
     * 例: atmosphere, setting, surrounding, void, darkness, wasteland, sky, waters など
     */
    CLEAN_ENVIRONMENT_PATTERN: /atmospher|\bsetting\b|surrounding|environment|backdrop|background|\bvoid\b|darkness|gloom|wasteland|\bsky\b(?!-?blue)|\bwaters\b|landscape|terrain|scenery|horizon|\bground\b|\bfloor\b/i,

    /**
     * クリーン出力: 固定で追加する語
     * ※ タグ型では ( ) が重み構文になるため、HEX は括弧なしで付与
     */
    CLEAN_POSITIVE_TAGS: 'even lighting, soft diffused lighting, plain solid white background, white backdrop',
    CLEAN_PREFIX_NATURAL: 'A single subject isolated on a plain, solid, pure white background.',
    CLEAN_POSITIVE_NATURAL: 'The subject is evenly lit with soft, diffused lighting that keeps its natural volume and form. It is set against a plain, solid, pure white background, with nothing drawn beneath the subject. There is no cast shadow or contact shadow. The surface of the subject has a matte finish, with no reflections. Thin or membrane-like parts such as wings are fully opaque, never see-through.',
    CLEAN_NEGATIVE_TAGS: '(cast shadow:1.4), (drop shadow:1.4), (ground shadow:1.4), (floor shadow:1.4), (contact shadow:1.3), colored background, gray background, black background, gradient background, translucent wings, see-through, mist, fog, glow, bloom, lens flare, bokeh, depth of field, particles, sparkle',

    /**
     * カンマ区切りのタグ列から影・特殊効果系のタグを除外
     * @param {string} text タグ列
     * @param {boolean} [dropFlat=false] true の場合 "flat lighting" 等の照明フラット否定語も除外（ネガティブ用。均一照明の指定と矛盾するため）
     */
    stripCleanEffectTerms(text, dropFlat = false) {
        if (!text) return '';
        return String(text).split(',')
            .map(t => t.trim())
            .filter(t => t && !this.CLEAN_EFFECT_PATTERN.test(t) && !(dropFlat && /\bflat (lighting|shading)\b/i.test(t)))
            .join(', ');
    },

    /**
     * 自然言語型の AI 生成文から、環境・雰囲気・影や効果の描写を除外（クリーン出力用）
     * 文を節（カンマ・セミコロン区切り）に分け、効果系の語を含む節は除外する。
     * 環境系の語を含む節は、直前の前置詞（against / within / in など）から後ろの句だけを切り落とし、
     * 句の前が残らない場合は節ごと除外する（被写体の特徴まで消えないようにするため）。
     */
    stripCleanEnvironmentText(text) {
        if (!text) return '';
        const triggerRe = /\b(against|within|amid|amidst|surrounded by|standing in|set in|set against|across|throughout|beneath a|under a|under the|in|on)\b/gi;
        const out = [];
        for (const sentence of String(text).trim().split(/(?<=[.!?])\s+/)) {
            const end = /[.!?]$/.test(sentence) ? sentence.slice(-1) : '';
            const body = end ? sentence.slice(0, -1) : sentence;
            const kept = [];
            for (let clause of body.split(/\s*[,;]\s*/)) {
                clause = clause.trim();
                if (!clause) continue;
                if (this.CLEAN_EFFECT_PATTERN.test(clause)) continue;
                if (this.CLEAN_ENVIRONMENT_PATTERN.test(clause)) {
                    const m = clause.match(this.CLEAN_ENVIRONMENT_PATTERN);
                    const head = clause.slice(0, m.index);
                    let cutAt = -1;
                    let t;
                    triggerRe.lastIndex = 0;
                    while ((t = triggerRe.exec(head)) !== null) cutAt = t.index;
                    const trimmed = cutAt > 0 ? clause.slice(0, cutAt).trim() : '';
                    if (trimmed.split(/\s+/).length >= 3
                        && !this.CLEAN_ENVIRONMENT_PATTERN.test(trimmed)
                        && !this.CLEAN_EFFECT_PATTERN.test(trimmed)) {
                        kept.push(trimmed);
                    }
                    continue;
                }
                // 直後の節（環境描写）を除外した結果、末尾に残る "standing in a desolate" 等の中途半端な前置詞句を取り除く
                clause = clause.replace(/\s+(?:standing |set |placed )?(?:in|on|against|within|under|beneath|amid) (?:an? |the )?(?:(?:eerie|desolate|gloomy|overcast|unnatural|ominous|rocky|dark)\s*)*$/i, '').trim();
                // "Its large" のような、所有格・冠詞で始まる2語以下の断片（直後の節を除外した名残）は取り除く
                if (clause && !(clause.split(/\s+/).length < 3 && /^(its|his|her|their|the|a|an)\b/i.test(clause))) kept.push(clause);
            }
            // 除外の結果、途中で切れた断片（"casting an eerie" / "standing in a desolate" 等）が残る場合は取り除く
            while (kept.length && /^(leaving|casting)\b|\b(a|an|the|of|in|on|against|within|eerie|desolate|gloomy|overcast|unnatural|ominous)$/i.test(kept[kept.length - 1])) {
                kept.pop();
            }
            if (kept.length) out.push(kept.join(', ') + end);
        }
        return out.join(' ');
    },

    /**
     * クリーン出力の適用（白単色背景・影や特殊効果なし）
     * @param {string} prompt 最終プロンプト
     * @param {string} negativePrompt 最終ネガティブプロンプト
     * @param {string} [modelType='sd15'] モデル系統
     * @param {boolean} [stripPrompt=false] true の場合、プロンプト中の影・効果系・環境系の語も除外（AI生成結果向け。タグ型はタグ単位、自然言語型は節・句単位）
     */
    applyCleanOutput(prompt, negativePrompt = '', modelType = 'sd15', stripPrompt = false) {
        const profile = modelProfiles.get(modelType);
        const isNatural = (profile.family === 'natural');
        let p = prompt ? prompt.trim() : '';
        let n = negativePrompt ? negativePrompt.trim() : '';

        if (isNatural) {
            // 自然言語型: ネガティブは効きにくいため肯定文で指定
            //   AI 生成文は環境・雰囲気・効果の描写を除外し、白背景の指定を文章の先頭と末尾の両方に置く
            //   （先頭に置くことで、文中に環境描写が残っていても白背景を優先させる）
            if (stripPrompt) p = this.stripCleanEnvironmentText(p);
            p = p
                ? `${this.CLEAN_PREFIX_NATURAL} ${p.replace(/[\s.]+$/, '')}. ${this.CLEAN_POSITIVE_NATURAL}`
                : `${this.CLEAN_PREFIX_NATURAL} ${this.CLEAN_POSITIVE_NATURAL}`;
            return { prompt: p, negative_prompt: n };
        }

        if (stripPrompt) {
            p = this.stripCleanEffectTerms(p)
                .split(',').map(t => t.trim())
                .filter(t => t && !this.CLEAN_BACKGROUND_PATTERN.test(t))
                .join(', ');
        }
        p = p ? `${p}, ${this.CLEAN_POSITIVE_TAGS}` : this.CLEAN_POSITIVE_TAGS;
        n = n ? `${n}, ${this.CLEAN_NEGATIVE_TAGS}` : this.CLEAN_NEGATIVE_TAGS;
        return { prompt: p, negative_prompt: n };
    },

    /**
     * テーマ修飾をプロンプトおよびネガティブプロンプトに適用
     */
    applyThemeToPrompt(prompt, negativePrompt = '', themeId = '', modelType = 'sd15', cleanOutput = false) {
        const theme = this.getThemeConfig(themeId);
        if (!theme) {
            return { prompt, negative_prompt: negativePrompt };
        }

        let effectivePrompt = prompt ? prompt.trim() : '';
        let effectiveNeg = negativePrompt ? negativePrompt.trim() : '';

        let prefix = theme.promptPrefix || '';
        let suffix = theme.promptSuffix || '';
        let themeNegSrc = theme.negativePrompt || '';

        // クリーン出力時はテーマ修飾から影・特殊効果系の語（およびフラット否定語）を除外
        if (cleanOutput) {
            const cleanedPrefix = this.stripCleanEffectTerms(prefix);
            const cleanedSuffix = this.stripCleanEffectTerms(suffix);
            prefix = cleanedPrefix ? `${cleanedPrefix}, ` : '';
            suffix = cleanedSuffix ? `, ${cleanedSuffix}` : '';
            themeNegSrc = this.stripCleanEffectTerms(themeNegSrc, true);
        }

        if (prefix || suffix) {
            if (effectivePrompt) {
                effectivePrompt = `${prefix}${effectivePrompt}${suffix}`;
            } else {
                effectivePrompt = `${prefix}${suffix}`.replace(/^, |, $/g, '').trim();
            }
        }

        if (themeNegSrc && themeNegSrc.trim()) {
            const themeNeg = themeNegSrc.trim();
            if (effectiveNeg) {
                if (!effectiveNeg.includes(themeNeg)) {
                    effectiveNeg = `${effectiveNeg}, ${themeNeg}`;
                }
            } else {
                effectiveNeg = themeNeg;
            }
        }

        // ネガティブが効かない系統（FLUX / Z-Image Turbo 等）では、テーマのネガティブも付与しない
        if (!modelProfiles.get(modelType).negativeSupported) effectiveNeg = '';

        return {
            prompt: effectivePrompt,
            negative_prompt: effectiveNeg
        };
    },

    /**
     * 日本語または英語のプロンプトから指定モデル系統向けに最適化されたプロンプトとネガティブプロンプトを生成 (AIアシスト)
     * @param {string} text ユーザー入力プロンプト
     * @param {string} [currentNegative] 既存のネガティブプロンプト
     * @param {string} [modelType='sd15'] モデル系統（lib/modelProfiles.js の系統名）
     * @param {string} [themeId=''] 生成テーマID
     * @param {boolean} [cleanOutput=false] クリーン出力
     * @param {string} [promptLang='en'] 出力言語 ('en' | 'ja')。系統の promptLangs に含まれない値は 'en' 扱い
     * @returns {Promise<{ prompt: string, negative_prompt: string, original_prompt: string, modelType: string, theme: string, promptLang: string }>}
     */
    async assistPrompt(text, currentNegative = '', modelType = 'sd15', themeId = '', cleanOutput = false, promptLang = 'en') {
        const result = await this._assistPromptCore(text, currentNegative, modelType, themeId, cleanOutput, promptLang);
        if (!cleanOutput || !result.prompt) return result;
        // AI 生成結果にもクリーン出力を適用（影・効果系タグの除外 + 白単色背景指定）
        const cleaned = this.applyCleanOutput(result.prompt, result.negative_prompt, result.modelType, true);
        return { ...result, prompt: cleaned.prompt, negative_prompt: cleaned.negative_prompt };
    },

    async _assistPromptCore(text, currentNegative = '', modelType = 'sd15', themeId = '', cleanOutput = false, promptLang = 'en') {
        // モデル系統プロファイル（別名は正規化される。family でプロンプトの書き方を切り替える）
        const profile = modelProfiles.get(modelType);
        // 出力言語: 系統が対応する言語のみ有効（それ以外は英語）
        const lang = profile.promptLangs.includes(promptLang) ? promptLang : 'en';
        const outJa = (lang === 'ja');

        if (!text || typeof text !== 'string' || !text.trim()) {
            return {
                prompt: '',
                negative_prompt: currentNegative || '',
                original_prompt: '',
                modelType,
                theme: themeId || '',
                promptLang: lang
            };
        }

        const type = profile.name;
        const family = profile.family;
        const themeConfig = this.getThemeConfig(themeId);

        try {
            let systemPrompt = '';

            if (family === 'natural') {
                // 自然言語型（汎用 / FLUX / SD3.5 / Qwen-Image / Z-Image 等）向け (文章・情景描写スタイル)
                const langName = outJa ? 'Japanese' : 'English';
                const negRule = profile.negativeSupported
                    ? 'For negative prompt, natural language models rarely need negative prompts; output an empty string "" unless the user explicitly asks to exclude something.'
                    : 'This model does NOT use negative prompts. ALWAYS output an empty string "" for negative_prompt, and write every desired quality as a positive statement inside the prompt instead.';
                const modelNote = profile.note ? `${profile.note}\n` : '';
                const jaNote = outJa ? 'Write the prompt in Japanese. Keep any text that must appear inside the image exactly as the user wrote it, wrapped in double quotes.\n' : '';
                systemPrompt = `You are an expert AI prompt engineer specialized in modern Natural Language Diffusion models (e.g. FLUX, Qwen-Image, Z-Image, SD 3.5, DiT).
Convert the user's idea into a rich, descriptive ${langName} natural language paragraph.
Describe the subject, environment, camera perspective, lighting, color palette, mood, and fine details in complete natural ${langName} sentences.
DO NOT output Danbooru tag lists or quality tags like "masterpiece, best quality, 1girl, 8k".
${negRule}
If a specific Theme/Style is specified, embody that style naturally throughout the paragraph description.
${modelNote}${jaNote}
Output ONLY valid JSON format:
{
  "prompt": "A vivid, descriptive ${langName} paragraph describing the scene in detail...",
  "negative_prompt": ""
}

${outJa ? `Examples:
User: 危険で恐ろしい魔剣を表現して
Assistant: {"prompt": "渦巻く深紅と紫の禍々しい霧の中に浮かぶ、伝説の呪われた魔剣。ぎざぎざに尖った黒曜石の刃には光る古代のルーン文字が刻まれ、装飾的な柄は黒ずんだゴシック調の鋼でできている。劇的な光、ダークファンタジーの雰囲気、被写界深度の浅いシネマティックなクローズアップ。", "negative_prompt": ""}

User: 桜の木の下で微笑む女子高生、春の日差し
Assistant: {"prompt": "満開の桜の木の下に立ち、やさしく微笑む黒髪の日本の女子高生。紺色の制服を着ている。春のあたたかな日差しの中、淡いピンクの花びらが空中を舞っている。シネマティックな構図、柔らかくぼけた背景、フォトリアルな光。", "negative_prompt": ""}

User: 看板に「営業中」と書かれた古い喫茶店
Assistant: {"prompt": "昔ながらの小さな喫茶店の外観。木の扉の横に吊るされた看板には、白い文字で「営業中」と書かれている。レンガの壁、ツタの絡まる窓、あたたかな室内の明かりがガラス越しに漏れている。夕暮れの穏やかな雰囲気。", "negative_prompt": ""}` : `Examples:
User: 危険で恐ろしい魔剣を表現して
Assistant: {"prompt": "A legendary dark cursed sword hovering amidst swirling crimson and violet demonic mist. The jagged, razor-sharp obsidian blade is etched with glowing ancient runes, while the ornate hilt is crafted from blackened gothic steel. Dramatic volumetric lighting, dark fantasy atmosphere, cinematic closeup with shallow depth of field.", "negative_prompt": ""}

User: 桜の木の下で微笑む女子高生、春の日差し
Assistant: {"prompt": "A beautiful Japanese high school girl with soft black hair, wearing a traditional navy school uniform, smiling warmly as she stands beneath fully blooming cherry blossom trees. Delicate pink petals drift through the air in the warm spring sunlight. Cinematic composition, soft bokeh background, photorealistic lighting.", "negative_prompt": ""}

User: 近未来都市の夜景、ネオン街
Assistant: {"prompt": "A sprawling futuristic cyberpunk metropolis at night viewed from street level. Towering skyscrapers with illuminated glass facades and vibrant neon holographic advertisements reflect across wet asphalt streets. Flying vehicles cruise between buildings under misty atmospheric lighting.", "negative_prompt": ""}`}`;
            } else if (family === 'sdxl') {
                // SDXL 系向け (ハイブリッド・クオリティスコア + シチュエーション文)
                systemPrompt = `You are an expert AI prompt engineer specialized in Stable Diffusion XL (SDXL) and high-resolution anime models (e.g. Pony, Animagine XL).
Convert the user's idea into an optimized SDXL hybrid prompt using quality scoring tags, stylistic descriptors, and clear descriptive phrases.
Include composition, lighting, camera angle, and style descriptors suitable for 1024x1024 generation.
If a specific Theme/Style is specified, incorporate appropriate aesthetic and quality tags for that theme.

Output ONLY valid JSON format:
{
  "prompt": "score_9, score_8_up, masterpiece, descriptive tags and phrases...",
  "negative_prompt": "score_4, score_5, score_6, worst quality, low quality, bad anatomy..."
}

Examples:
User: 危険で恐ろしい魔剣を表現して
Assistant: {"prompt": "score_9, score_8_up, masterpiece, a terrifying cursed demonic sword, jagged dark blade glowing with ominous crimson aura, intricate ornate hilt, dark fantasy art, item focus, solo, no humans, dramatic lighting, 8k resolution", "negative_prompt": "score_4, score_5, score_6, human, person, hands, worst quality, low quality, blurry"}

User: 桜の木の下で微笑む女子高生、春の日差し
Assistant: {"prompt": "score_9, score_8_up, masterpiece, 1girl, cute japanese high school girl, school uniform, gentle smile, standing under blooming cherry blossom trees, falling cherry petals, warm spring sunshine, soft lens flare, anime visual novel style", "negative_prompt": "score_4, score_5, score_6, worst quality, low quality, bad anatomy, bad hands, extra digits"}

User: 近未来都市の夜景、ネオン街
Assistant: {"prompt": "score_9, score_8_up, masterpiece, futuristic cyberpunk city at night, vibrant neon signs, towering futuristic skyscrapers, wet street reflections, cinematic lighting, ultra detailed environment", "negative_prompt": "score_4, score_5, score_6, worst quality, low quality, blurry, text, watermark"}`;
            } else {
                // SD 1.5 系向け (Danbooruタグ羅列型)
                systemPrompt = `You are an expert AI prompt engineer specialized in Stable Diffusion 1.5 image generation.
Convert the user's idea into high-quality, comma-separated Danbooru-style English tags and recommended negative prompt tags.

CRITICAL RULES:
1. When the input describes an item, weapon, or object without explicitly asking for a character:
   - Must add composition tags: "item focus, weapon focus, solo, no humans, simple background, intricate details".
   - Set negative prompt to exclude people: "human, person, character, warrior, knight, hands, holding weapon, low quality, worst quality, blurry".
2. When the input describes a character:
   - Detail appearance, costume, expression, pose, lighting, atmosphere, masterpiece, best quality.
   - Set negative prompt: "worst quality, low quality, bad anatomy, bad hands, missing fingers, extra digits, blurry".
3. When the input describes scenery:
   - Detail scenery, architecture, mood, lighting, 8k.
   - Set negative prompt: "worst quality, low quality, blurry, text, watermark".
4. If a specific Theme/Style is specified, add the core aesthetic tags of that theme.

Output ONLY valid JSON format:
{
  "prompt": "tag1, tag2, tag3, masterpiece, best quality",
  "negative_prompt": "worst quality, low quality..."
}

Examples:
User: 危険で恐ろしい魔剣を表現して
Assistant: {"prompt": "cursed dark magic sword, glowing crimson and purple demonic aura, sharp jagged blade, ornate hilt, dark fantasy, weapon focus, item focus, solo, no humans, simple dark background, masterpiece, 8k", "negative_prompt": "human, person, character, warrior, knight, hands, holding weapon, low quality, worst quality, blurry"}

User: 桜の木の下で微笑む女子高生、春の日差し
Assistant: {"prompt": "1girl, japanese high school girl, gentle smile, school uniform, standing under blooming cherry blossom trees, falling petals, warm spring sunlight, soft focus, masterpiece, best quality", "negative_prompt": "worst quality, low quality, bad anatomy, bad hands, extra digits, blurry"}

User: 近未来都市の夜景、ネオン街
Assistant: {"prompt": "futuristic cyberpunk metropolis at night, neon billboards, glowing signs, wet asphalt with reflections, skyscrapers, cinematic lighting, 8k resolution, scenery focus", "negative_prompt": "worst quality, low quality, blurry, text, watermark"}`;
            }

            // クリーン出力: 影・特殊効果・背景描写を LLM に出力させない（背景は後段で白単色を付与）
            if (cleanOutput) {
                systemPrompt += `

CLEAN OUTPUT MODE (highest priority, overrides the rules above):
- The image must have even, soft lighting with NO cast shadows and NO special effects. Keep the subject's own form, volume and anatomy (e.g. muscle definition) natural.
- NEVER mention: shadow, cel shading, dramatic/volumetric/cinematic lighting, mist, fog, haze, smoke, glow, aura, bloom, lens flare, bokeh, depth of field, particles, sparkles, reflections, atmosphere.
- Do NOT describe any background, scenery or environment, and never output tags like "simple background", "white background" or "dark background" (ignore any rule above that asks for them). The background is added separately as a plain solid white background.
- Do NOT describe any floor, ground, surface or what the subject stands on.
- State the subject's own colors explicitly (e.g. "grey skin", "dark brown fur"). Describe thin parts such as wings, fins or capes as opaque, never translucent or see-through.`;
            }

            let userContent = text.trim();
            if (themeConfig) {
                userContent += ` (Theme/Style: ${themeConfig.name})`;
                // クリーン出力: テーマは被写体の外見にだけ適用させ、環境・雰囲気・照明の描写を足させない
                if (cleanOutput) {
                    userContent += " Apply this style only to the subject's own appearance, never to any environment, atmosphere or lighting.";
                }
            }

            const messages = [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userContent }
            ];

            // 自然言語型は文章が長く（日本語出力は更にトークンを消費する）、220 では JSON が途切れるため増やす
            const maxTokens = family === 'natural' ? (outJa ? 640 : 400) : 220;
            const reply = await this.runChatCompletion(messages, { max_tokens: maxTokens, temperature: 0.1 });
            if (reply) {
                let cleaned = reply.trim()
                    .replace(/^```json\s*/i, '')
                    .replace(/^```\s*/i, '')
                    .replace(/\s*```$/i, '')
                    .trim();

                const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
                if (jsonMatch) {
                    try {
                        const parsed = JSON.parse(jsonMatch[0]);
                        let optimizedPrompt = parsed.prompt ? String(parsed.prompt).trim() : '';
                        let optimizedNeg = parsed.negative_prompt ? String(parsed.negative_prompt).trim() : '';
                        
                        // ネガティブが効かない系統（FLUX / Z-Image Turbo 等）は常に空にする
                        if (!profile.negativeSupported) {
                            optimizedNeg = '';
                        } else if (currentNegative && currentNegative.trim()) {
                            if (optimizedNeg) {
                                optimizedNeg = `${currentNegative.trim()}, ${optimizedNeg}`;
                            } else {
                                optimizedNeg = currentNegative.trim();
                            }
                        }

                        if (optimizedPrompt) {
                            return {
                                prompt: optimizedPrompt,
                                negative_prompt: optimizedNeg,
                                original_prompt: text,
                                modelType: type,
                                theme: themeId || '',
                                promptLang: lang
                            };
                        }
                    } catch (pe) {
                        console.warn('[translator] JSON parse warning in assistPrompt:', pe.message);
                    }
                }
            }

            // フォールバック: 日本語出力の指定時は原文のまま、英語出力は直訳
            let direct = outJa ? text.trim() : await this.translateJaToEn(text);
            let fallbackNeg = this._fallbackNegative(profile, currentNegative);
            
            if (themeConfig) {
                const themed = this.applyThemeToPrompt(direct, fallbackNeg, themeId, type, cleanOutput);
                direct = themed.prompt;
                fallbackNeg = themed.negative_prompt;
            }

            return {
                prompt: direct,
                negative_prompt: fallbackNeg,
                original_prompt: text,
                modelType: type,
                theme: themeId || '',
                promptLang: lang
            };
        } catch (e) {
            console.error('[translator] assistPrompt error:', e);
            let direct = outJa ? text.trim() : await this.translateJaToEn(text);
            let fallbackNeg = this._fallbackNegative(profile, currentNegative);
            if (themeConfig) {
                const themed = this.applyThemeToPrompt(direct, fallbackNeg, themeId, type, cleanOutput);
                direct = themed.prompt;
                fallbackNeg = themed.negative_prompt;
            }
            return {
                prompt: direct,
                negative_prompt: fallbackNeg,
                original_prompt: text,
                modelType: type,
                theme: themeId || '',
                promptLang: lang
            };
        }
    },

    /**
     * AI アシスト失敗時（フォールバック）のネガティブプロンプト
     * ネガティブが効かない系統は空、自然言語型は指定がなければ空、タグ型は標準の低品質除外タグ
     */
    _fallbackNegative(profile, currentNegative) {
        if (!profile.negativeSupported) return '';
        return currentNegative || (profile.family === 'natural' ? '' : 'worst quality, low quality, normal quality, blurry');
    }
};
