/**
 * 画像タイトル AI 一括命名 API（title が空の画像が対象）
 * POST /api/titles  : 一括命名をバックグラウンドで開始（実行中なら何もせず状況を返す）
 * POST /api/titles?action=generate : body { prompt } から LLM 設定のAIでタイトルを1件生成して返す（保存はしない）
 * GET  /api/titles  : 進捗取得 { running, total, done, failed, lastId }
 * ※ ローカル LLM は同一プロセス内で直列実行するため、1 件ずつ処理する。
 */
const state = (globalThis.__titleBackfill = globalThis.__titleBackfill || {
    running: false, total: 0, done: 0, failed: 0, lastId: null, error: ''
});

async function runBackfill() {
    const imageModel = $loadLib('imageModel.js');
    const translator = $loadLib('translator.js');
    try {
        const targets = imageModel.findUntitledImages();
        Object.assign(state, { running: true, total: targets.length, done: 0, failed: 0, lastId: null, error: '' });
        for (const row of targets) {
            // 元プロンプトを優先し、空なら英訳を使用
            const source = row.prompt || row.translated_prompt || '';
            const title = await translator.generateTitle(source);
            if (title) {
                imageModel.setTitle(row.id, title);
                state.done++;
            } else {
                state.failed++;
            }
            state.lastId = row.id;
        }
    } catch (e) {
        state.error = e.message;
    } finally {
        state.running = false;
    }
}

exports.handler = async function() {
    if ($request.method === 'POST' && $request.getQuery('action', '') === 'generate') {
        let body = $request.body || {};
        if (typeof body === 'string') {
            try { body = JSON.parse(body); } catch (e) { body = {}; }
        }
        const prompt = (body.prompt || '').trim();
        if (!prompt) {
            $response.status(400);
            return { success: false, error: 'プロンプトが空です' };
        }
        const title = await $loadLib('translator.js').generateTitle(prompt);
        if (!title) {
            $response.status(500);
            return { success: false, error: 'タイトルを生成できませんでした（LLM設定を確認してください）' };
        }
        return { success: true, title };
    }
    if ($request.method === 'POST') {
        if (!state.running) {
            state.running = true;
            runBackfill();
        }
    }
    return { success: true, ...state };
};
