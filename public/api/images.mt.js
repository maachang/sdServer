/**
 * 画像一覧取得 API
 * GET /api/images
 * query: keyword, limit, offset
 */
exports.handler = async function() {
    const imageModel = $loadLib('imageModel.js');

    const keyword = $request.getQuery('keyword', '');
    const groupTag = $request.getQuery('groupTag', '');
    const sortBy = $request.getQuery('sortBy', 'created_at');
    // 1ページの最大件数は 120 件（それ以上の指定は 120 に丸める）
    const limit = Math.min(Math.max(parseInt($request.getQuery('limit', '20'), 10) || 20, 1), 120);
    const offset = parseInt($request.getQuery('offset', '0'), 10) || 0;
    const action = $request.getQuery('action', '');

    try {
        // POST 等によるグループタグ更新アクション
        if (action === 'updateGroupTag') {
            const body = $request.body || {};
            const id = parseInt(body.id, 10);
            const tag = body.group_tag !== undefined ? body.group_tag : (body.groupTag || '');
            if (!id) {
                $response.status(400);
                return { success: false, error: 'IDが指定されていません' };
            }
            const updated = imageModel.updateGroupTag(id, tag);
            const groupTags = imageModel.getGroupTags();
            return {
                success: true,
                data: updated,
                groupTags,
                message: 'グループタグを更新しました'
            };
        }

        // POST によるタイトル更新アクション（編集画面のタイトル単体保存）
        if (action === 'updateTitle') {
            const body = $request.body || {};
            const id = parseInt(body.id, 10);
            if (!id) {
                $response.status(400);
                return { success: false, error: 'IDが指定されていません' };
            }
            if (!imageModel.getImageById(id)) {
                $response.status(404);
                return { success: false, error: '画像が見つかりません' };
            }
            const title = Array.from(String(body.title || '').trim()).slice(0, 100).join('');
            imageModel.setTitle(id, title);
            return { success: true, data: imageModel.getImageById(id), message: 'タイトルを更新しました' };
        }

        const result = imageModel.findImages({ keyword, groupTag, sortBy, limit, offset });
        const groupTags = imageModel.getGroupTags();
        return {
            success: true,
            groupTags,
            ...result
        };
    } catch (e) {
        $response.status(500);
        return {
            success: false,
            error: e.message
        };
    }
};
