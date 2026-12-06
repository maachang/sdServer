/**
 * 仮登録 API（画像を作らず、生成条件だけを履歴に登録する）
 * POST /api/draft
 * body: { id?, title, prompt（必須）, negative_prompt, width, height, steps, cfg_scale, seed,
 *         sampler_name, theme, clean_output, group_tag, server_id, server_name, server_select_id }
 *  - id なし: 仮登録を新規作成（image_path は空文字）
 *  - id あり: 既存の仮登録を更新（画像つきのレコードは対象外）
 * 仮登録から画像を生成して保存（/api/save に id 指定）すると、同じレコードに画像が付く。
 */
exports.handler = async function() {
    const imageModel = $loadLib('imageModel.js');
    const validate = $loadLib('validate.js');
    const schema = $loadLib('validates/draft.js');

    if ($request.method !== 'POST') {
        $response.status(405);
        return { success: false, error: 'Method Not Allowed' };
    }

    const check = validate.check($request.body || {}, schema);
    if (!check.valid) {
        $response.status(400);
        return { success: false, errors: check.errors };
    }
    const d = check.data;

    try {
        let recordId;
        if (d.id) {
            const existing = imageModel.getImageById(d.id);
            if (!existing) {
                $response.status(404);
                return { success: false, error: '仮登録が見つかりません' };
            }
            if (!existing.is_draft) {
                $response.status(400);
                return { success: false, error: '画像のあるレコードは仮登録として更新できません' };
            }
            imageModel.updateImage(d.id, {
                title: d.title, prompt: d.prompt, negative_prompt: d.negative_prompt,
                width: d.width, height: d.height, steps: d.steps, cfg_scale: d.cfg_scale,
                seed: d.seed, sampler_name: d.sampler_name, theme: d.theme,
                clean_output: d.clean_output, group_tag: d.group_tag,
                server_id: d.server_id || undefined, server_name: d.server_name || undefined,
                server_select_id: d.server_select_id
            });
            recordId = d.id;
        } else {
            recordId = imageModel.createImage({
                title: d.title, prompt: d.prompt, negative_prompt: d.negative_prompt,
                width: d.width, height: d.height, steps: d.steps, cfg_scale: d.cfg_scale,
                seed: d.seed, sampler_name: d.sampler_name, theme: d.theme,
                clean_output: d.clean_output, group_tag: d.group_tag,
                server_id: d.server_id, server_name: d.server_name,
                server_select_id: d.server_select_id,
                image_path: ''
            });
        }
        return {
            success: true,
            data: imageModel.getImageById(recordId),
            message: d.id ? '仮登録を更新しました' : '仮登録しました'
        };
    } catch (e) {
        $response.status(500);
        return { success: false, error: e.message };
    }
};
