/**
 * sd-server (stable-diffusion.cpp 等) 連携モジュール
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// モデル系統プロファイル（lib/modelProfiles.js）。$loadLib が使えない環境では相対 require
const modelProfiles = (typeof $loadLib !== 'undefined') ? $loadLib('modelProfiles.js') : require('./modelProfiles.js');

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

function saveConf(confName, data) {
    try {
        const confPath = path.join(process.cwd(), 'conf', `${confName}.json`);
        fs.writeFileSync(confPath, JSON.stringify(data, null, 2), 'utf8');
        return true;
    } catch (e) {
        console.error('[sdClient] Failed to save config:', e);
        return false;
    }
}

// グループ指定の ID プレフィックス（例: "group:qwen2.1-turbo"）
const GROUP_PREFIX = 'group:';

// サーバーごとの処理中タスク数・最終割り当て時刻（プロセス内共有）
if (!global.__sdServerLoad) {
    global.__sdServerLoad = new Map();
}

// 画面表示向けに、旧名称の modelType（qwen / dit / pony / animagine）を現行の系統名へ正規化する（保存済みの設定ファイルは書き換えない）
function withNormalizedType(servers) {
    return servers.map(s => ({ ...s, modelType: s.modelType ? (modelProfiles.normalize(s.modelType) || s.modelType) : s.modelType }));
}

// サーバーが有効（アクティブ）か。enabled 未設定の既存設定は有効として扱う
function isEnabled(s) {
    return !s || s.enabled !== false;
}

// グループのメンバー（無効なサーバーは選択対象外）
function getGroupMembers(conf, groupId) {
    return (conf.servers || []).filter(s => s.groupId && s.groupId === groupId && isEnabled(s));
}

function resolveServer(conf, serverId) {
    const servers = conf.servers || [];
    const enabledServers = servers.filter(isEnabled);
    // グループ指定時は先頭メンバーを代表として返す（modelType / defaults の参照用）
    if (serverId && typeof serverId === 'string' && serverId.startsWith(GROUP_PREFIX)) {
        const groupId = serverId.slice(GROUP_PREFIX.length);
        const members = getGroupMembers(conf, groupId);
        if (members.length > 0) return members[0];
        if (servers.some(s => s.groupId && s.groupId === groupId)) {
            throw new Error(`グループ [${groupId}] に有効な SD サーバーがありません`);
        }
    }
    if (serverId) {
        const found = servers.find(s => s.id === serverId || s.name === serverId);
        if (found) {
            // 無効（非アクティブ）なサーバーは選択できない
            if (!isEnabled(found)) throw new Error(`SD サーバー [${found.name || found.id}] は無効（非アクティブ）です`);
            return found;
        }
    }
    if (conf.activeServer) {
        const found = enabledServers.find(s => s.id === conf.activeServer || s.name === conf.activeServer);
        if (found) return found;
    }
    if (enabledServers.length > 0) {
        return enabledServers[0];
    }
    if (servers.length > 0) {
        throw new Error('有効な SD サーバーがありません（SDサーバー設定で有効にしてください）');
    }
    return {
        id: 'default',
        name: 'デフォルト SD サーバー',
        baseUrl: conf.baseUrl || 'http://127.0.0.1:8080',
        endpoint: conf.endpoint || '/sdapi/v1/txt2img',
        timeoutMs: conf.timeoutMs !== undefined ? conf.timeoutMs : 600000
    };
}

module.exports = {
    /**
     * SDサーバー設定の解決
     */
    resolveServer(serverId) {
        const conf = loadConf('sdServer') || {};
        const srv = resolveServer(conf, serverId);
        return {
            ...srv,
            baseUrl: srv.baseUrl || conf.baseUrl || 'http://127.0.0.1:8080'
        };
    },

    /**
     * グループ指定（"group:xxx"）なら、処理中タスク数が最小のメンバーを選んで返す。
     * 同数の場合は最後に割り当てた時刻が最も古いサーバー（ラウンドロビン）。
     * グループ指定でなければ通常の resolveServer と同じ。
     * 呼び出し側は選択後に acquireServer / releaseServer で負荷を記録すること。
     */
    pickServer(serverId) {
        const conf = loadConf('sdServer') || {};
        if (serverId && typeof serverId === 'string' && serverId.startsWith(GROUP_PREFIX)) {
            const members = getGroupMembers(conf, serverId.slice(GROUP_PREFIX.length));
            if (members.length > 0) {
                let best = null;
                let bestBusy = Infinity;
                let bestLast = Infinity;
                for (const m of members) {
                    const st = global.__sdServerLoad.get(m.id) || { busy: 0, last: 0 };
                    if (st.busy < bestBusy || (st.busy === bestBusy && st.last < bestLast)) {
                        best = m;
                        bestBusy = st.busy;
                        bestLast = st.last;
                    }
                }
                return { ...best, baseUrl: best.baseUrl || conf.baseUrl || 'http://127.0.0.1:8080' };
            }
        }
        return this.resolveServer(serverId);
    },

    /** サーバーの処理中タスク数を +1 */
    acquireServer(id) {
        const st = global.__sdServerLoad.get(id) || { busy: 0, last: 0 };
        st.busy++;
        st.last = Date.now();
        global.__sdServerLoad.set(id, st);
    },

    /** サーバーの処理中タスク数を -1 */
    releaseServer(id) {
        const st = global.__sdServerLoad.get(id);
        if (st && st.busy > 0) st.busy--;
    },

    /**
     * SDサーバー定義一覧の取得
     */
    getServerList() {
        const conf = loadConf('sdServer') || {};
        const servers = conf.servers || [];
        // 選択可能なのは有効なサーバーのみ（全て無効なら空配列）
        if (servers.length > 0) {
            return withNormalizedType(servers.filter(isEnabled));
        }
        if (servers.length === 0) {
            return [{
                id: 'default',
                name: 'デフォルト SD サーバー',
                baseUrl: conf.baseUrl || 'http://127.0.0.1:8080',
                endpoint: conf.endpoint || '/sdapi/v1/txt2img',
                timeoutMs: conf.timeoutMs !== undefined ? conf.timeoutMs : 600000,
                description: 'デフォルト接続先'
            }];
        }
        return withNormalizedType(servers);
    },

    /**
     * sd-server を呼び出して画像生成を実行
     * @param {Object} params
     * @param {AbortSignal} [clientSignal] クライアント切断や手動キャンセル検知用 Signal
     * @returns {Promise<{ base64Data: string, seed: number, rawResponse?: any, serverInfo?: any }>}
     */
    async generate(params, clientSignal) {
        const conf = loadConf('sdServer') || {};
        const server = resolveServer(conf, params.serverId || params.server_id);
        const baseUrl = server.baseUrl || conf.baseUrl || 'http://127.0.0.1:8080';
        const endpoint = server.endpoint || conf.endpoint || '/sdapi/v1/txt2img';
        const timeoutMs = server.timeoutMs !== undefined ? server.timeoutMs : (conf.timeoutMs !== undefined ? conf.timeoutMs : 600000);

        const url = `${baseUrl.replace(/\/$/, '')}${endpoint}`;

        // 継承順: リクエスト指定値 > サーバー個別 defaults > 系統 defaults > 共通 defaults > ハードコード規定値
        const srvDefaults = server.defaults || {};
        const typeDefaults = modelProfiles.get(server.modelType).defaults || {};
        const globalDefaults = conf.defaults || {};

        const effectiveWidth = params.width || srvDefaults.width || typeDefaults.width || globalDefaults.width || 512;
        const effectiveHeight = params.height || srvDefaults.height || typeDefaults.height || globalDefaults.height || 512;
        const effectiveSteps = params.steps || srvDefaults.steps || typeDefaults.steps || globalDefaults.steps || 20;
        const effectiveCfg = params.cfg_scale !== undefined ? params.cfg_scale : (srvDefaults.cfg_scale !== undefined ? srvDefaults.cfg_scale : (typeDefaults.cfg_scale !== undefined ? typeDefaults.cfg_scale : (globalDefaults.cfg_scale !== undefined ? globalDefaults.cfg_scale : 7.0)));
        const effectiveSampler = params.sampler_name || srvDefaults.sampler_name || typeDefaults.sampler_name || globalDefaults.sampler_name || 'euler_a';

        // OpenAI API 互換 /v1/images/generations 形式および sd-server 独自パラメータをマッピング
        const payload = {
            prompt: params.prompt,
            negative_prompt: params.negative_prompt || '',
            size: `${effectiveWidth}x${effectiveHeight}`,
            width: effectiveWidth,
            height: effectiveHeight,
            steps: effectiveSteps,
            cfg_scale: effectiveCfg,
            seed: params.seed !== undefined && params.seed !== -1 ? params.seed : Math.floor(Math.random() * 2147483647),
            sampler_name: effectiveSampler,
            batch_size: 1,
            n_iter: 1,
            n: 1,
            response_format: 'b64_json'
        };

        const controller = new AbortController();
        let timer = null;
        if (timeoutMs > 0) {
            timer = setTimeout(() => {
                console.log(`[sdClient] Generation timed out after ${timeoutMs}ms. Canceling sd-server generation...`);
                controller.abort(new Error('TIMEOUT'));
                // タイムアウト時も sd-server に中断信号を送信
                this.sendCancelSignal(baseUrl).catch(() => {});
            }, timeoutMs);
        }

        // クライアント側（ブラウザのリロード・離脱・手動キャンセル）からのキャンセル連動
        const onClientAbort = () => {
            console.log('[sdClient] Client aborted the request. Canceling sd-server generation...');
            controller.abort(new Error('CLIENT_ABORTED'));
            // sd-server に中断信号を送信
            this.sendCancelSignal(baseUrl).catch(() => {});
        };

        if (clientSignal) {
            if (clientSignal.aborted) {
                onClientAbort();
            } else {
                clientSignal.addEventListener('abort', onClientAbort, { once: true });
            }
        }

        try {
            console.log(`[sdClient] Requesting sd-server: ${url}`, {
                prompt: payload.prompt,
                size: payload.size,
                steps: payload.steps,
                seed: payload.seed,
                timeoutMs
            });

            // 1. まず sdcpp 非同期ジョブAPI (/sdcpp/v1/img_gen) を試行 (ソケットタイムアウト完全回避)
            try {
                const sdcppPayload = {
                    prompt: payload.prompt,
                    negative_prompt: payload.negative_prompt,
                    width: effectiveWidth,
                    height: effectiveHeight,
                    seed: payload.seed,
                    sample_params: {
                        sample_steps: effectiveSteps,
                        sample_method: effectiveSampler,
                        guidance: {
                            txt_cfg: effectiveCfg
                        }
                    },
                    output_format: 'png',
                    output_compression: 100
                };

                const jobInitRes = await fetch(`${baseUrl.replace(/\/$/, '')}/sdcpp/v1/img_gen`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(sdcppPayload),
                    signal: AbortSignal.timeout(5000)
                });

                if (jobInitRes.status === 200 || jobInitRes.status === 202) {
                    const jobData = await jobInitRes.json();
                    if (jobData && jobData.id) {
                        const jobId = jobData.id;
                        const pollUrl = `${baseUrl.replace(/\/$/, '')}${jobData.poll_url || `/sdcpp/v1/jobs/${jobId}`}`;
                        console.log(`[sdClient] sdcpp async job created: ${jobId}. Polling ${pollUrl}...`);
                        // ジョブ開始を呼び出し側へ通知（中断時に「SD 側は処理を続ける」旨を案内する判定に使う）
                        if (typeof params.onJobCreated === 'function') {
                            try { params.onJobCreated(jobId); } catch (e) {}
                        }

                        const startTime = Date.now();
                        while (Date.now() - startTime < timeoutMs) {
                            if (controller.signal.aborted) {
                                fetch(`${baseUrl.replace(/\/$/, '')}/sdcpp/v1/jobs/${jobId}/cancel`, { method: 'POST' }).catch(() => {});
                                // サンプリング中のジョブは cancel しても SD 側が止まらないため、
                                // 実際にジョブが終わるまで待つ Promise を例外に載せる（呼び出し側がサーバーを解放するタイミングに使う）
                                const abortedErr = controller.signal.reason?.message === 'CLIENT_ABORTED'
                                    ? new Error('クライアントによって生成が中断（キャンセル）されました')
                                    : new Error(`sd-server への画像生成リクエストがタイムアウトしました (${Math.round(timeoutMs / 1000)}秒経過)`);
                                abortedErr.drain = this.waitJobEnd(pollUrl, timeoutMs);
                                throw abortedErr;
                            }

                            await new Promise(r => setTimeout(r, 1500));

                            try {
                                const pollRes = await fetch(pollUrl, { signal: AbortSignal.timeout(4000) });
                                if (pollRes.ok) {
                                    const st = await pollRes.json();
                                    if (st.status === 'completed') {
                                        const b64 = st.result?.images?.[0]?.b64_json || st.result?.data?.[0]?.b64_json || '';
                                        if (!b64) {
                                            throw new Error('sdcpp ジョブから画像データ(Base64)を取得できませんでした');
                                        }
                                        return {
                                            base64Data: b64.replace(/^data:image\/\w+;base64,/, ''),
                                            seed: payload.seed,
                                            serverInfo: { id: server.id, name: server.name },
                                            rawResponse: st
                                        };
                                    } else if (st.status === 'failed' || st.status === 'cancelled') {
                                        const errMsg = st.error?.message || (typeof st.error === 'string' ? st.error : st.status);
                                        throw new Error(`sd-server ジョブエラー: ${errMsg}`);
                                    }
                                }
                            } catch (pe) {
                                if (pe.message && pe.message.includes('sd-server ジョブエラー')) throw pe;
                            }
                        }

                        throw new Error(`sd-server への画像生成リクエストがタイムアウトしました (${Math.round(timeoutMs / 1000)}秒経過)`);
                    }
                }
            } catch (sdcppErr) {
                if (controller.signal.aborted || (sdcppErr.message && (sdcppErr.message.includes('キャンセル') || sdcppErr.message.includes('タイムアウト') || sdcppErr.message.includes('ジョブエラー')))) {
                    throw sdcppErr;
                }
                console.log('[sdClient] sdcpp API fallback to synchronous endpoint:', sdcppErr.message);
            }

            // 2. 同期エンドポイントへのフォールバック実行
            const res = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload),
                signal: controller.signal
            });

            if (!res.ok) {
                const errText = await res.text();
                throw new Error(`sd-server error (${res.status}): ${errText}`);
            }

            const json = await res.json();

            // レスポンス解析 (OpenAI形式: data[0].b64_json、または images[0] 等)
            let b64 = '';
            if (json.data && json.data.length > 0 && json.data[0].b64_json) {
                b64 = json.data[0].b64_json;
            } else if (json.images && json.images.length > 0) {
                b64 = json.images[0];
            } else if (typeof json === 'string') {
                b64 = json;
            } else if (json.b64_json) {
                b64 = json.b64_json;
            } else {
                throw new Error('sd-server から画像データ(Base64)を取得できませんでした');
            }

            // data:image/...;base64, プレフィックスが付いている場合は除去
            b64 = b64.replace(/^data:image\/\w+;base64,/, '');

            return {
                base64Data: b64,
                seed: payload.seed,
                serverInfo: {
                    id: server.id,
                    name: server.name
                },
                rawResponse: json
            };
        } catch (e) {
            // ジョブ追跡用の drain 付きの中断エラーは、そのまま呼び出し側へ渡す
            if (e && e.drain) throw e;
            if (controller.signal.aborted) {
                if (controller.signal.reason?.message === 'CLIENT_ABORTED' || e.message === 'CLIENT_ABORTED') {
                    throw new Error('クライアントによって生成が中断（キャンセル）されました');
                }
                // タイムアウト時
                throw new Error(`sd-server への画像生成リクエストがタイムアウトしました (${Math.round(timeoutMs / 1000)}秒経過。sd-serverの中断処理を実行しました)`);
            }
            throw e;
        } finally {
            if (timer) clearTimeout(timer);
            if (clientSignal) {
                clientSignal.removeEventListener('abort', onClientAbort);
            }
        }
    },

    /**
     * sdcpp ジョブが終了状態になる（または追跡不能になる）まで待つ。
     * 中断したジョブは SD サーバー側で完走するまでサーバーがふさがるため、その間はサーバーを「処理中」扱いに保つ用途。
     * 常に resolve する（reject しない）。
     * @param {string} pollUrl ジョブのポーリング URL
     * @param {number} maxMs 最大待機時間(ms)。0 以下は 10 分
     * @returns {Promise<string>} 終了理由 (completed|failed|cancelled|gone|unreachable|timeout)
     */
    async waitJobEnd(pollUrl, maxMs) {
        const limit = maxMs > 0 ? maxMs : 600000;
        const startTime = Date.now();
        let errorCount = 0;
        while (Date.now() - startTime < limit) {
            await new Promise(r => setTimeout(r, 3000));
            try {
                const res = await fetch(pollUrl, { signal: AbortSignal.timeout(4000) });
                if (res.status === 404) return 'gone';
                if (res.ok) {
                    errorCount = 0;
                    const st = await res.json();
                    if (st.status === 'completed' || st.status === 'failed' || st.status === 'cancelled') {
                        return st.status;
                    }
                } else if (++errorCount >= 5) {
                    return 'unreachable';
                }
            } catch (e) {
                // 連続で接続できない場合は追跡を打ち切る（サーバーダウン等）
                if (++errorCount >= 5) return 'unreachable';
            }
        }
        return 'timeout';
    },

    /**
     * sd-server (stable-diffusion.cpp) への中断リクエスト送信
     * @param {string} baseUrl
     * @param {string} [jobId]
     */
    async sendCancelSignal(baseUrl, jobId) {
        if (!baseUrl) return;
        const base = baseUrl.replace(/\/$/, '');

        if (jobId) {
            try {
                await fetch(`${base}/sdcpp/v1/jobs/${jobId}/cancel`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    signal: AbortSignal.timeout(2000)
                });
                return;
            } catch (e) {}
        }

        const endpoints = [
            { path: '/cancel', method: 'POST' },
            { path: '/sdapi/v1/interrupt', method: 'POST' }
        ];

        await Promise.allSettled(endpoints.map(ep =>
            fetch(`${base}${ep.path}`, {
                method: ep.method,
                headers: { 'Content-Type': 'application/json' },
                signal: AbortSignal.timeout(2000)
            }).catch(() => {})
        ));
    },

    /**
     * Base64画像データをファイルとして保存
     * @param {string} base64Data
     * @returns {string} 保存先Web公開パス (/uploads/...)
     */
    saveImageFile(base64Data) {
        const uploadDir = path.join(process.cwd(), 'public', 'uploads');
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }

        const fileName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}.png`;
        const filePath = path.join(uploadDir, fileName);

        const buffer = Buffer.from(base64Data, 'base64');
        fs.writeFileSync(filePath, buffer);

        return `/uploads/${fileName}`;
    },

    /**
     * 全設定の取得
     */
    getAllConfig() {
        const conf = loadConf('sdServer') || {};
        const servers = conf.servers || [];
        const activeServer = conf.activeServer || (servers[0] ? servers[0].id : 'default');
        return {
            activeServer,
            servers: withNormalizedType(servers).map(s => ({ ...s, enabled: isEnabled(s) })),
            defaults: conf.defaults || {
                width: 512,
                height: 512,
                steps: 20,
                cfg_scale: 7.0,
                sampler_name: 'euler_a',
                seed: -1
            },
            // モデル系統の一覧は lib/modelProfiles.js が唯一の定義元（conf 側には持たない）
            options: { ...(conf.options || {}), modelTypes: modelProfiles.list() }
        };
    },

    /**
     * デフォルトサーバーの変更
     */
    setActiveServer(serverId) {
        const conf = loadConf('sdServer') || {};
        const target = (conf.servers || []).find(s => s.id === serverId);
        if (target && !isEnabled(target)) {
            throw new Error('無効（非アクティブ）なサーバーはデフォルトに設定できません');
        }
        conf.activeServer = serverId;
        saveConf('sdServer', conf);
        return this.getAllConfig();
    },

    /**
     * サーバーの有効 / 無効（アクティブ / 非アクティブ）切り替え
     */
    setServerEnabled(serverId, enabled) {
        const conf = loadConf('sdServer') || {};
        const srv = (conf.servers || []).find(s => s.id === serverId);
        if (!srv) throw new Error(`SD サーバー [${serverId}] が見つかりません`);
        srv.enabled = !!enabled;
        saveConf('sdServer', conf);
        return this.getAllConfig();
    },

    /**
     * サーバーの追加 / 更新
     */
    saveServer(serverData) {
        const conf = loadConf('sdServer') || {};
        if (!conf.servers) conf.servers = [];

        const id = (serverData.id || `server-${Date.now()}`).trim();
        const warnings = [];
        // モデル系統は modelProfiles に定義された系統のみ許可（旧名称 qwen / dit / pony / animagine は現行名へ正規化）
        const normalizedType = modelProfiles.normalize(serverData.modelType || 'sd15');
        if (!normalizedType) {
            throw new Error(`未対応のモデル系統です: ${serverData.modelType}`);
        }
        const item = {
            id: id,
            name: (serverData.name || id).trim(),
            modelType: normalizedType,
            baseUrl: (serverData.baseUrl || 'http://127.0.0.1:8080').trim().replace(/\/+$/, ''),
            endpoint: (serverData.endpoint || '/sdapi/v1/txt2img').trim(),
            timeoutMs: parseInt(serverData.timeoutMs, 10) || 600000,
            description: (serverData.description || '').trim()
        };

        // 有効 / 無効（未指定なら既存の値を引き継ぎ、新規は有効）
        const prev = conf.servers.find(s => s.id === id);
        item.enabled = serverData.enabled !== undefined ? serverData.enabled !== false : isEnabled(prev);

        // グループ（任意）。同一グループは同一 modelType のサーバーのみ許可
        const groupId = (serverData.groupId || '').trim();
        if (groupId) {
            if (!/^[a-zA-Z0-9_.\-]+$/.test(groupId)) {
                throw new Error('グループIDは半角英数字・ . _ - のみ使用できます');
            }
            // 同一グループで系統が異なる場合は、保存は許可し警告を返す（AI アシスト・defaults はグループ先頭メンバーの系統が使われるため）
            const conflicts = conf.servers.filter(s => s.id !== id && s.groupId === groupId && (modelProfiles.normalize(s.modelType) || 'sd15') !== item.modelType);
            if (conflicts.length > 0) {
                warnings.push(`グループ [${groupId}] に、モデル系統が異なるサーバー（${conflicts.map(c => c.name || c.id).join(' / ')}）があります。AIアシストと推奨パラメータは、グループ先頭のサーバーの系統が使われます。`);
            }
            item.groupId = groupId;
        }

        if (serverData.defaults && typeof serverData.defaults === 'object') {
            const defs = {};
            if (serverData.defaults.width) defs.width = parseInt(serverData.defaults.width, 10);
            if (serverData.defaults.height) defs.height = parseInt(serverData.defaults.height, 10);
            if (serverData.defaults.steps) defs.steps = parseInt(serverData.defaults.steps, 10);
            if (serverData.defaults.cfg_scale !== undefined && serverData.defaults.cfg_scale !== '') {
                defs.cfg_scale = parseFloat(serverData.defaults.cfg_scale);
            }
            if (serverData.defaults.sampler_name) defs.sampler_name = serverData.defaults.sampler_name.trim();

            if (Object.keys(defs).length > 0) {
                item.defaults = defs;
            }
        }

        const existingIdx = conf.servers.findIndex(s => s.id === id);
        if (existingIdx >= 0) {
            conf.servers[existingIdx] = item;
        } else {
            conf.servers.push(item);
        }

        if (!conf.activeServer) {
            conf.activeServer = id;
        }

        saveConf('sdServer', conf);
        // warnings: 保存はしたが注意が必要な点（グループ内の系統不一致など）
        return { ...this.getAllConfig(), warnings };
    },

    /**
     * サーバーの削除
     */
    deleteServer(serverId) {
        const conf = loadConf('sdServer') || {};
        if (!conf.servers) return this.getAllConfig();

        conf.servers = conf.servers.filter(s => s.id !== serverId);
        if (conf.activeServer === serverId) {
            conf.activeServer = conf.servers[0]?.id || '';
        }

        saveConf('sdServer', conf);
        return this.getAllConfig();
    },

    /**
     * デフォルトパラメータの保存
     */
    saveDefaults(defaultsData) {
        const conf = loadConf('sdServer') || {};
        conf.defaults = {
            width: parseInt(defaultsData.width, 10) || 512,
            height: parseInt(defaultsData.height, 10) || 512,
            steps: parseInt(defaultsData.steps, 10) || 20,
            cfg_scale: parseFloat(defaultsData.cfg_scale) || 7.0,
            sampler_name: defaultsData.sampler_name || 'euler_a',
            seed: parseInt(defaultsData.seed, 10) !== undefined ? parseInt(defaultsData.seed, 10) : -1
        };
        saveConf('sdServer', conf);
        return this.getAllConfig();
    },

    /**
     * サーバー接続テスト
     */
    async testServerConnection(serverData) {
        const baseUrl = (serverData.baseUrl || 'http://127.0.0.1:8080').trim().replace(/\/+$/, '');
        const endpoint = (serverData.endpoint || '/sdapi/v1/txt2img').trim();

        // テスト用候補URL
        const testUrls = [];
        if (endpoint.startsWith('/sdapi')) {
            testUrls.push(`${baseUrl}/sdapi/v1/samplers`);
            testUrls.push(`${baseUrl}/sdapi/v1/sd-models`);
            testUrls.push(`${baseUrl}/sdapi/v1/options`);
        } else if (endpoint.startsWith('/v1')) {
            testUrls.push(`${baseUrl}/v1/models`);
        }
        testUrls.push(`${baseUrl}/`);

        let lastError = null;
        for (const url of testUrls) {
            try {
                const res = await fetch(url, {
                    method: 'GET',
                    headers: { 'Accept': 'application/json, text/plain, */*' },
                    signal: AbortSignal.timeout(4000)
                });
                if (res.ok || res.status === 404 || res.status === 405) {
                    return {
                        success: true,
                        status: res.status,
                        url: url,
                        message: `接続に成功しました (${baseUrl} - HTTP ${res.status})`
                    };
                }
            } catch (err) {
                lastError = err;
            }
        }

        return {
            success: false,
            error: lastError ? `接続失敗: ${lastError.message}` : '接続できませんでした'
        };
    }
};
