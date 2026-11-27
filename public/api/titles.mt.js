/**
 * 画像タイトル AI 一括命名 API（title が空の画像が対象）
 * POST /api/titles  : 一括命名をバックグラウンドで開始（実行中なら何もせず状況を返す）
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
    if ($request.method === 'POST') {
        if (!state.running) {
            state.running = true;
            runBackfill();
        }
    }
    return { success: true, ...state };
};
