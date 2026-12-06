/**
 * 画像データモデル (SQLite3 - 永続化ファイルストレージ)
 */
const fs = require('node:fs');
const path = require('node:path');

const DB_PATH = path.join(process.cwd(), 'data', 'images.sqlite3');

function getDbModule() {
    if (typeof $db !== 'undefined') {
        return $db;
    }
    try {
        const maachangHome = process.env.MAACHANG_HOME || path.resolve(__dirname, '../../maachang');
        return require(path.join(maachangHome, 'src', 'db.js'));
    } catch (e) {
        throw new Error('Database module not accessible: ' + e.message);
    }
}

function getDb() {
    const dbModule = getDbModule();
    return {
        get: (sql, params = []) => dbModule.get(sql, params, DB_PATH),
        all: (sql, params = []) => dbModule.all(sql, params, DB_PATH),
        run: (sql, params = []) => dbModule.run(sql, params, DB_PATH),
        exec: (sql) => dbModule.exec(sql, DB_PATH)
    };
}

function getDefaultServerInfo() {
    try {
        const confPath = path.join(process.cwd(), 'conf', 'sdServer.json');
        if (fs.existsSync(confPath)) {
            const raw = fs.readFileSync(confPath, 'utf8');
            const clean = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
            const conf = JSON.parse(clean);
            const servers = conf.servers || [];
            const activeId = conf.activeServer;
            const found = servers.find(s => s.id === activeId) || servers[0];
            if (found) {
                return { id: found.id, name: found.name || found.id };
            }
        }
    } catch (e) {}
    return { id: 'server-1', name: '画像汎用(192.168.0.233)' };
}

function normalizeImageRecord(row) {
    if (!row) return row;
    const defServer = getDefaultServerInfo();
    if (!row.server_id || row.server_id === 'default') {
        row.server_id = defServer.id;
    }
    if (!row.server_name || row.server_name === 'デフォルト SD サーバー') {
        row.server_name = defServer.name;
    }
    if (!row.title) {
        row.title = '';
    }
    if (!row.theme) {
        row.theme = '';
    }
    if (!row.group_tag) {
        row.group_tag = '';
    }
    row.clean_output = row.clean_output ? 1 : 0;
    // 仮登録（画像なし）: image_path が空のレコード
    row.is_draft = row.image_path ? 0 : 1;
    // 画像ファイル自体の最終更新時刻（ISO 8601 / UTC）。ファイルが無い場合は null
    row.image_updated_at = null;
    if (row.image_path) {
        try {
            const fullPath = path.join(process.cwd(), 'public', row.image_path.replace(/^\//, ''));
            row.image_updated_at = fs.statSync(fullPath).mtime.toISOString();
        } catch (e) {}
    }
    return row;
}

/**
 * PNGファイル内の tEXt / iTXt チャンクから生成パラメータを抽出
 * @param {string} filePath 
 */
function parsePngMetadata(filePath) {
    try {
        const buf = fs.readFileSync(filePath);
        let offset = 8;
        let paramsText = '';
        while (offset < buf.length) {
            const length = buf.readUInt32BE(offset);
            const type = buf.toString('ascii', offset + 4, offset + 8);
            if (type === 'tEXt' || type === 'iTXt') {
                const chunkStr = buf.slice(offset + 8, offset + 8 + length).toString('utf8');
                if (chunkStr.startsWith('parameters\0') || chunkStr.startsWith('parameters ')) {
                    paramsText = chunkStr.replace(/^parameters[\0 ]/, '');
                    break;
                }
            }
            offset += 12 + length;
        }

        let prompt = '';
        let negative_prompt = '';
        let width = 512;
        let height = 512;
        let steps = 20;
        let cfg_scale = 7.0;
        let seed = -1;
        let sampler_name = 'euler_a';

        if (paramsText) {
            // SDCPP JSON 形式の抽出
            const sdcppMatch = paramsText.match(/SDCPP:\s*(\{.*\})/s);
            if (sdcppMatch) {
                try {
                    const sdcpp = JSON.parse(sdcppMatch[1]);
                    if (sdcpp.prompt) {
                        prompt = sdcpp.prompt.positive || '';
                        negative_prompt = sdcpp.prompt.negative || '';
                    }
                    if (sdcpp.width) width = sdcpp.width;
                    if (sdcpp.height) height = sdcpp.height;
                    if (sdcpp.seed !== undefined) seed = sdcpp.seed;
                    if (sdcpp.sampling?.steps) steps = sdcpp.sampling.steps;
                    if (sdcpp.sampling?.guidance?.txt_cfg) cfg_scale = sdcpp.sampling.guidance.txt_cfg;
                } catch (e) {}
            }

            if (!prompt) {
                // A1111 互換テキスト形式
                const lines = paramsText.split('\n');
                let negIdx = -1;
                let stepsIdx = -1;
                for (let i = 0; i < lines.length; i++) {
                    if (lines[i].startsWith('Negative prompt:')) negIdx = i;
                    if (lines[i].startsWith('Steps:')) stepsIdx = i;
                }

                if (negIdx !== -1) {
                    prompt = lines.slice(0, negIdx).join('\n').trim();
                    const negEnd = stepsIdx !== -1 ? stepsIdx : lines.length;
                    negative_prompt = lines.slice(negIdx, negEnd).join('\n').replace(/^Negative prompt:\s*/, '').trim();
                } else if (stepsIdx !== -1) {
                    prompt = lines.slice(0, stepsIdx).join('\n').trim();
                } else {
                    prompt = paramsText.trim();
                }
            }
        }

        return { prompt, negative_prompt, width, height, steps, cfg_scale, seed, sampler_name };
    } catch (e) {
        return null;
    }
}

/**
 * uploads フォルダ内の実体ファイルと DB レコードの同期（未登録ファイルのリカバリ）
 */
function syncUploadsFolder(db) {
    const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
    if (!fs.existsSync(uploadsDir)) return;

    try {
        const files = fs.readdirSync(uploadsDir).filter(f => f.toLowerCase().endsWith('.png'));
        if (files.length === 0) return;

        const existingRows = db.all('SELECT image_path FROM images');
        const existingPaths = new Set((existingRows || []).map(r => r.image_path));

        for (const file of files) {
            const relPath = `/uploads/${file}`;
            if (!existingPaths.has(relPath)) {
                const fullPath = path.join(uploadsDir, file);
                const stat = fs.statSync(fullPath);
                
                // ファイル名タイムスタンプ (1787574629276_... 形式) または mtime
                let createdAtDate = stat.mtime;
                const tsMatch = file.match(/^(\d{13})/);
                if (tsMatch) {
                    const parsedTs = parseInt(tsMatch[1], 10);
                    if (!isNaN(parsedTs)) createdAtDate = new Date(parsedTs);
                }
                const createdAtIso = createdAtDate.toISOString();

                // PNG メタデータ解析
                const meta = parsePngMetadata(fullPath) || {};
                const prompt = meta.prompt || file.replace(/\.png$/i, '');
                const negative_prompt = meta.negative_prompt || '';
                const width = meta.width || 512;
                const height = meta.height || 512;
                const steps = meta.steps || 20;
                const cfg_scale = meta.cfg_scale || 7.0;
                const seed = meta.seed !== undefined ? meta.seed : -1;
                const sampler_name = meta.sampler_name || 'euler_a';

                const defServer = getDefaultServerInfo();
                db.run(`
                    INSERT INTO images (
                        prompt, negative_prompt, translated_prompt, translated_negative_prompt,
                        width, height, steps, cfg_scale, seed, sampler_name,
                        image_path, parent_id, server_id, server_name, theme, generation_time_ms, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    prompt,
                    negative_prompt,
                    prompt, // translated_prompt
                    negative_prompt,
                    width,
                    height,
                    steps,
                    cfg_scale,
                    seed,
                    sampler_name,
                    relPath,
                    null,
                    defServer.id,
                    defServer.name,
                    '', // theme
                    0,
                    createdAtIso,
                    createdAtIso
                ]);
                console.log(`[imageModel] Restored image record from uploads: ${relPath}`);
            }
        }
    } catch (e) {
        console.error('[imageModel] Error syncing uploads folder:', e);
    }
}

function initTable() {
    const dataDir = path.dirname(DB_PATH);
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    const db = getDb();
    
    // 既存テーブルへのカラム追加マイグレーション
    try {
        const sqlPath = path.join(process.cwd(), 'schema', 'images.sql');
        if (fs.existsSync(sqlPath)) {
            const sql = fs.readFileSync(sqlPath, 'utf8');
            // テーブル作成文のみまず実行（インデックスはカラム追加後に実行）
            const tableSql = sql.split('CREATE INDEX')[0];
            db.exec(tableSql);
        }

        const columns = db.all("PRAGMA table_info(images)");
        const colNames = (columns || []).map(c => c.name);

        if (!colNames.includes('title')) {
            db.exec("ALTER TABLE images ADD COLUMN title TEXT DEFAULT ''");
        }
        if (!colNames.includes('generation_time_ms')) {
            db.exec("ALTER TABLE images ADD COLUMN generation_time_ms INTEGER DEFAULT 0");
        }
        if (!colNames.includes('translated_prompt')) {
            db.exec("ALTER TABLE images ADD COLUMN translated_prompt TEXT DEFAULT ''");
        }
        if (!colNames.includes('translated_negative_prompt')) {
            db.exec("ALTER TABLE images ADD COLUMN translated_negative_prompt TEXT DEFAULT ''");
        }
        if (!colNames.includes('server_id')) {
            db.exec("ALTER TABLE images ADD COLUMN server_id TEXT DEFAULT ''");
        }
        if (!colNames.includes('server_name')) {
            db.exec("ALTER TABLE images ADD COLUMN server_name TEXT DEFAULT ''");
        }
        if (!colNames.includes('server_select_id')) {
            db.exec("ALTER TABLE images ADD COLUMN server_select_id TEXT DEFAULT ''");
        }
        if (!colNames.includes('theme')) {
            db.exec("ALTER TABLE images ADD COLUMN theme TEXT DEFAULT ''");
        }
        if (!colNames.includes('group_tag')) {
            db.exec("ALTER TABLE images ADD COLUMN group_tag TEXT DEFAULT ''");
        }
        if (!colNames.includes('clean_output')) {
            db.exec("ALTER TABLE images ADD COLUMN clean_output INTEGER DEFAULT 0");
        }

        // インデックス作成
        db.exec("CREATE INDEX IF NOT EXISTS idx_images_created_at ON images(created_at DESC)");
        db.exec("CREATE INDEX IF NOT EXISTS idx_images_parent_id ON images(parent_id)");
        db.exec("CREATE INDEX IF NOT EXISTS idx_images_theme ON images(theme)");
        db.exec("CREATE INDEX IF NOT EXISTS idx_images_group_tag ON images(group_tag)");

        // 過去画像レコードのサーバー未設定項目をデフォルト値で補完
        const defServer = getDefaultServerInfo();
        db.run("UPDATE images SET server_id = ?, server_name = ? WHERE server_id IS NULL OR server_id = '' OR server_id = 'default' OR server_name IS NULL OR server_name = '' OR server_name = 'デフォルト SD サーバー'", [defServer.id, defServer.name]);
    } catch (e) {
        console.error('[imageModel] Migration error:', e);
    }

    // uploads フォルダ内の実体ファイルとの自動同期
    syncUploadsFolder(db);
}

// 初回テーブル作成
try {
    initTable();
} catch (e) {
    console.error('Error initializing images table:', e);
}

module.exports = {
    /**
     * 画像一覧取得（検索・グループタグ絞り込み・ソート・ページネーション対応）
     */
    findImages(options = {}) {
        const db = getDb();
        const { keyword = '', groupTag = '', sortBy = 'created_at', limit = 20, offset = 0 } = options;
        let sql = 'SELECT * FROM images';
        const whereClauses = [];
        const params = [];

        if (keyword && keyword.trim() !== '') {
            whereClauses.push('(title LIKE ? OR prompt LIKE ? OR negative_prompt LIKE ? OR translated_prompt LIKE ? OR translated_negative_prompt LIKE ? OR theme LIKE ? OR group_tag LIKE ?)');
            const k = `%${keyword.trim()}%`;
            params.push(k, k, k, k, k, k, k);
        }

        if (groupTag !== undefined && groupTag !== '') {
            if (groupTag === '__empty__') {
                whereClauses.push("(group_tag IS NULL OR group_tag = '')");
            } else {
                whereClauses.push('group_tag = ?');
                params.push(groupTag.trim());
            }
        }

        if (whereClauses.length > 0) {
            sql += ' WHERE ' + whereClauses.join(' AND ');
        }

        // ソート順の判定
        if (sortBy === 'group' || sortBy === 'group_tag') {
            // グループタグ順（未分類は末尾）→ 作成日時新しい順
            sql += ` ORDER BY CASE WHEN group_tag IS NULL OR group_tag = '' THEN 1 ELSE 0 END, group_tag ASC, created_at DESC LIMIT ? OFFSET ?`;
        } else {
            // デフォルト：作成日時新しい順
            sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
        }
        params.push(limit, offset);

        const rows = (db.all(sql, params) || []).map(normalizeImageRecord);

        // カウントクエリ
        let countSql = 'SELECT COUNT(*) as count FROM images';
        const countParams = [];
        const countClauses = [];

        if (keyword && keyword.trim() !== '') {
            countClauses.push('(title LIKE ? OR prompt LIKE ? OR negative_prompt LIKE ? OR translated_prompt LIKE ? OR translated_negative_prompt LIKE ? OR theme LIKE ? OR group_tag LIKE ?)');
            const k = `%${keyword.trim()}%`;
            countParams.push(k, k, k, k, k, k, k);
        }

        if (groupTag !== undefined && groupTag !== '') {
            if (groupTag === '__empty__') {
                countClauses.push("(group_tag IS NULL OR group_tag = '')");
            } else {
                countClauses.push('group_tag = ?');
                countParams.push(groupTag.trim());
            }
        }

        if (countClauses.length > 0) {
            countSql += ' WHERE ' + countClauses.join(' AND ');
        }

        const totalResult = db.get(countSql, countParams);
        const total = totalResult ? totalResult.count : 0;

        return {
            items: rows,
            total,
            limit,
            offset,
            groupTag,
            sortBy
        };
    },

    /**
     * 登録済みのユニークなグループタグ一覧を取得（画像数付き）
     */
    getGroupTags() {
        const db = getDb();
        const sql = `
            SELECT group_tag, COUNT(*) as count
            FROM images
            WHERE group_tag IS NOT NULL AND group_tag != ''
            GROUP BY group_tag
            ORDER BY count DESC, group_tag ASC
        `;
        return db.all(sql) || [];
    },

    /**
     * 特定画像のグループタグのみを更新
     */
    updateGroupTag(id, groupTag) {
        const db = getDb();
        const tag = (groupTag || '').trim();
        const now = new Date().toISOString();
        db.run('UPDATE images SET group_tag = ?, updated_at = ? WHERE id = ?', [tag, now, id]);
        return this.getImageById(id);
    },

    /**
     * ID指定で画像取得
     */
    getImageById(id) {
        const db = getDb();
        const row = db.get('SELECT * FROM images WHERE id = ?', [id]);
        return normalizeImageRecord(row);
    },

    /**
     * 画像データ挿入
     */
    createImage(data) {
        const db = getDb();
        const now = new Date().toISOString();
        const defServer = getDefaultServerInfo();
        const serverId = data.server_id || data.serverId || defServer.id;
        const serverName = data.server_name || data.serverName || defServer.name;
        // 生成画面で選んだサーバー選択肢（単体 ID または "group:xxx"）。再編集時の復元用
        const serverSelectId = data.server_select_id || data.serverSelectId || '';
        const theme = data.theme || '';
        const groupTag = (data.group_tag !== undefined ? data.group_tag : (data.groupTag || '')).trim();
        const cleanOutput = (data.clean_output === true || data.clean_output === 1) ? 1 : 0;

        const sql = `
            INSERT INTO images (
                title, prompt, negative_prompt, translated_prompt, translated_negative_prompt,
                width, height, steps, cfg_scale, seed, sampler_name,
                image_path, parent_id, server_id, server_name, server_select_id, theme, group_tag, clean_output, generation_time_ms, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;
        const result = db.run(sql, [
            (data.title || '').trim(),
            data.prompt,
            data.negative_prompt || '',
            data.translated_prompt || '',
            data.translated_negative_prompt || '',
            data.width || 512,
            data.height || 512,
            data.steps || 20,
            data.cfg_scale || 7.0,
            data.seed !== undefined ? data.seed : -1,
            data.sampler_name || 'euler_a',
            data.image_path || '', // 仮登録（画像なし）は空文字
            data.parent_id || null,
            serverId,
            serverName,
            serverSelectId,
            theme,
            groupTag,
            cleanOutput,
            data.generation_time_ms || 0,
            now,
            now
        ]);
        return result.lastInsertRowid;
    },

    /**
     * 画像データ更新（上書き保存）
     */
    updateImage(id, data) {
        const db = getDb();
        const existing = this.getImageById(id);
        if (!existing) return false;

        const now = new Date().toISOString();
        const defServer = getDefaultServerInfo();
        const serverId = data.server_id !== undefined ? data.server_id : (data.serverId !== undefined ? data.serverId : (existing.server_id || defServer.id));
        const serverName = data.server_name !== undefined ? data.server_name : (data.serverName !== undefined ? data.serverName : (existing.server_name || defServer.name));
        const serverSelectId = data.server_select_id !== undefined ? data.server_select_id : (data.serverSelectId !== undefined ? data.serverSelectId : (existing.server_select_id || ''));
        const theme = data.theme !== undefined ? data.theme : (existing.theme || '');
        const groupTag = data.group_tag !== undefined ? data.group_tag.trim() : (data.groupTag !== undefined ? data.groupTag.trim() : (existing.group_tag || ''));
        const cleanOutput = data.clean_output !== undefined ? ((data.clean_output === true || data.clean_output === 1) ? 1 : 0) : (existing.clean_output ? 1 : 0);

        // 新しい画像ファイルが保存され、かつ既存ファイルと異なる場合は古いファイルを削除
        if (data.image_path && existing.image_path && data.image_path !== existing.image_path) {
            try {
                const oldFullPath = path.join(process.cwd(), 'public', existing.image_path.replace(/^\//, ''));
                if (fs.existsSync(oldFullPath)) {
                    fs.unlinkSync(oldFullPath);
                }
            } catch (e) {
                console.error('[imageModel] Failed to remove old image file on update:', e);
            }
        }

        const sql = `
            UPDATE images SET
                title = ?,
                prompt = ?,
                negative_prompt = ?,
                translated_prompt = ?,
                translated_negative_prompt = ?,
                width = ?,
                height = ?,
                steps = ?,
                cfg_scale = ?,
                seed = ?,
                sampler_name = ?,
                image_path = ?,
                server_id = ?,
                server_name = ?,
                server_select_id = ?,
                theme = ?,
                group_tag = ?,
                clean_output = ?,
                generation_time_ms = ?,
                updated_at = ?
            WHERE id = ?
        `;
        db.run(sql, [
            data.title !== undefined ? String(data.title).trim() : (existing.title || ''),
            data.prompt !== undefined ? data.prompt : existing.prompt,
            data.negative_prompt !== undefined ? data.negative_prompt : existing.negative_prompt,
            data.translated_prompt !== undefined ? data.translated_prompt : existing.translated_prompt,
            data.translated_negative_prompt !== undefined ? data.translated_negative_prompt : existing.translated_negative_prompt,
            data.width !== undefined ? data.width : existing.width,
            data.height !== undefined ? data.height : existing.height,
            data.steps !== undefined ? data.steps : existing.steps,
            data.cfg_scale !== undefined ? data.cfg_scale : existing.cfg_scale,
            data.seed !== undefined ? data.seed : existing.seed,
            data.sampler_name !== undefined ? data.sampler_name : existing.sampler_name,
            data.image_path !== undefined ? data.image_path : existing.image_path,
            serverId,
            serverName,
            serverSelectId,
            theme,
            groupTag,
            cleanOutput,
            data.generation_time_ms !== undefined ? data.generation_time_ms : existing.generation_time_ms,
            now,
            id
        ]);
        return id;
    },

    /**
     * タイトル未設定（空）の画像一覧取得（AI 自動命名の対象）
     */
    findUntitledImages() {
        const db = getDb();
        const rows = db.all("SELECT id, prompt, translated_prompt FROM images WHERE title IS NULL OR title = '' ORDER BY id ASC");
        return rows || [];
    },

    /**
     * タイトルのみ更新（updated_at は変更しない。画像自体の差し替えではないため）
     */
    setTitle(id, title) {
        const db = getDb();
        db.run('UPDATE images SET title = ? WHERE id = ?', [String(title || '').trim(), id]);
    },

    /**
     * 画像削除
     */
    deleteImage(id) {
        const db = getDb();
        const item = this.getImageById(id);
        if (!item) return false;

        // DBレコード削除
        db.run('DELETE FROM images WHERE id = ?', [id]);

        // 実画像ファイルの削除（存在する場合）
        try {
            if (item.image_path) {
                const fullPath = path.join(process.cwd(), 'public', item.image_path.replace(/^\//, ''));
                if (fs.existsSync(fullPath)) {
                    fs.unlinkSync(fullPath);
                }
            }
        } catch (e) {
            console.error('Failed to delete image file:', e);
        }

        return true;
    }
};
