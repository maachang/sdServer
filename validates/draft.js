/**
 * 仮登録（画像を作らずに生成条件だけ保存）リクエストのバリデーション定義
 * プロンプトのみ必須。他は画像生成 (validates/image.js) と同じ検証を再利用する。
 */
const image = require('./image.js');

module.exports = {
    id: { type: 'int', required: false, default: null },
    title: { type: 'string', required: false, maxLen: 100, default: '' },
    prompt: image.prompt,
    negative_prompt: image.negative_prompt,
    width: image.width,
    height: image.height,
    steps: image.steps,
    cfg_scale: image.cfg_scale,
    seed: image.seed,
    sampler_name: image.sampler_name,
    theme: image.theme,
    clean_output: image.clean_output,
    group_tag: image.group_tag,
    server_id: { type: 'string', required: false, default: '' },
    server_name: { type: 'string', required: false, default: '' },
    server_select_id: { type: 'string', required: false, default: '' }
};
