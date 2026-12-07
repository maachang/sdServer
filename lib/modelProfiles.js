/**
 * モデル系統（modelType）プロファイル定義
 *
 * 系統ごとの「プロンプトの書き方」「ネガティブの扱い」「推奨 defaults」をここに集約する。
 * 系統を追加するときは PROFILES に 1 件足すだけでよい（translator.js などに分岐を足さない）。
 *
 * family:
 *   'sd15'    : Danbooru タグ羅列型
 *   'sdxl'    : 品質スコアタグ + 短文のハイブリッド型
 *   'natural' : 自然言語（英文の情景描写）型
 * negativeSupported:
 *   false の系統はネガティブプロンプトが効かないため、AI アシストは出力せず、UI も入力欄を無効化する
 * promptLangs:
 *   AI アシストの出力言語の選択肢。2 つ以上ある系統は、生成画面に言語の選択を表示する（先頭が既定）
 * defaults:
 *   系統の推奨 defaults（継承順: リクエスト > サーバー個別 > 系統 > 共通 > ハードコード）
 */

const PROFILES = {
    sd15: {
        family: 'sd15',
        label: '🏷️ SD 1.5系 (タグ羅列型 / AnyLoRA・Realistic等)',
        badge: '🏷️ SD 1.5系',
        badgeColor: { bg: '#e0e7ff', fg: '#3730a3' },
        desc: 'Danbooruタグやカンマ区切りの単語で指示。軽量・高速。',
        negativeSupported: true,
        promptLangs: ['en'],
        defaults: {}
    },
    sdxl: {
        family: 'sdxl',
        label: '⚡ SDXL系 (ハイブリッド型 / Pony・Animagine等)',
        badge: '⚡ SDXL系',
        badgeColor: { bg: '#fef3c7', fg: '#92400e' },
        desc: '品質タグ(score_9等)とシチュエーション文の複合指示。高解像度。',
        negativeSupported: true,
        promptLangs: ['en'],
        defaults: {}
    },
    natural: {
        family: 'natural',
        label: '🧠 自然言語型・汎用 (その他のDiT系)',
        badge: '🧠 自然言語型',
        badgeColor: { bg: '#ede9fe', fg: '#5b21b6' },
        desc: '英文の長文・情景描写文で指示。系統が特定できないDiT系モデル向けの汎用設定。',
        negativeSupported: true,
        promptLangs: ['en'],
        defaults: {}
    },
    flux: {
        family: 'natural',
        label: '🌊 FLUX (FLUX.1 / FLUX.2)',
        badge: '🌊 FLUX',
        badgeColor: { bg: '#cffafe', fg: '#155e75' },
        desc: '英文の長文で指示。ネガティブプロンプトは効かないため、除外したいものは肯定表現で書く。',
        negativeSupported: false,
        promptLangs: ['en'],
        note: 'The target model is FLUX. It uses a strong T5 text encoder, so write fluent, fairly long English prose (about 60-120 words). Put the main subject first, then the setting, lighting and composition. FLUX ignores negative prompts, so express every desired quality positively.',
        defaults: {}
    },
    sd3: {
        family: 'natural',
        label: '🎞️ SD 3.5',
        badge: '🎞️ SD 3.5',
        badgeColor: { bg: '#fce7f3', fg: '#9d174d' },
        desc: '英文の自然文で指示。ネガティブプロンプトも使用可能。',
        negativeSupported: true,
        promptLangs: ['en'],
        note: 'The target model is Stable Diffusion 3.5. Write clear English prose (about 40-100 words) describing subject, setting, lighting and style. A short negative prompt is allowed (e.g. "blurry, low quality, deformed").',
        defaults: {}
    },
    'qwen-image': {
        family: 'natural',
        label: '🀄 Qwen-Image (通常版)',
        badge: '🀄 Qwen-Image',
        badgeColor: { bg: '#dcfce7', fg: '#166534' },
        desc: '詳細な自然文で指示。多言語対応で、画像内に文字を入れる指示（引用符で囲む）に強い。AIアシストの出力言語は英語／日本語を選べる。',
        negativeSupported: true,
        promptLangs: ['en', 'ja'],
        note: 'The target model is Qwen-Image. Write a detailed, concrete description (about 80-150 words) covering subject, setting, lighting, composition and style. It renders text inside images well: when the image must contain text, keep that text exactly as the user wrote it and wrap it in double quotes.',
        defaults: {}
    },
    'qwen-image-turbo': {
        family: 'natural',
        label: '⚡ Qwen-Image Turbo (Lightning等の少ステップ蒸留版)',
        badge: '⚡ Qwen-Image Turbo',
        badgeColor: { bg: '#d1fae5', fg: '#065f46' },
        desc: '詳細な自然文で指示。CFGを使わないためネガティブプロンプトは効かない。AIアシストの出力言語は英語／日本語を選べる。',
        negativeSupported: false,
        promptLangs: ['en', 'ja'],
        note: 'The target model is Qwen-Image (distilled few-step version). It does not use negative prompts, so express every desired quality positively. Write a detailed, concrete description (about 80-150 words) covering subject, setting, lighting, composition and style. It renders text inside images well: when the image must contain text, keep that text exactly as the user wrote it and wrap it in double quotes.',
        defaults: { steps: 8, cfg_scale: 1 }
    },
    'z-image-turbo': {
        family: 'natural',
        label: '⚡ Z-Image Turbo (少ステップ蒸留版)',
        badge: '⚡ Z-Image Turbo',
        badgeColor: { bg: '#ffedd5', fg: '#9a3412' },
        desc: '自然文で指示。CFGを使わないためネガティブプロンプトは効かない。除外したいものは肯定表現で書く。',
        negativeSupported: false,
        promptLangs: ['en'],
        note: 'The target model is Z-Image Turbo. Write natural English prose (about 80-150 words) with concrete visual details instead of vague adjectives like "beautiful". It does not use negative prompts, so express every desired quality positively (e.g. "sharp focus, crisp details" instead of excluding blur). Framing (only when the main subject is a person or creature; NEVER for objects such as armor, weapons, items or icons, which are simply shown centered and complete without any mention of a body or figure): if the user asks for the whole body, the full figure, or for the person to fit inside the frame, begin the prompt with an explicit full-body framing such as "A full-body shot of ..., the entire figure visible from head to toe, feet included, with margin around the figure", and describe the pose and outfit from head to feet. Do not let face or clothing details turn the shot into a portrait or upper-body close-up.',
        // 幅・高さは系統では指定しない（サーバー個別 defaults → 共通 defaults に従う。以前は 512x768 の縦長だったが、グループ新規作成が意図せず縦長になるため廃止）
        defaults: { steps: 8, cfg_scale: 1 }
    },
    'z-image-base': {
        family: 'natural',
        label: '🖼️ Z-Image Base',
        badge: '🖼️ Z-Image Base',
        badgeColor: { bg: '#fef9c3', fg: '#854d0e' },
        desc: '自然文で指示。ネガティブプロンプトも使用可能。',
        negativeSupported: true,
        promptLangs: ['en'],
        note: 'The target model is Z-Image Base. Write natural English prose (about 80-150 words) with concrete visual details instead of vague adjectives. A short negative prompt is allowed.',
        defaults: { steps: 30, cfg_scale: 4 }
    }
};

// 旧名称・別名 → 現行の系統名
const ALIASES = {
    qwen: 'qwen-image',
    dit: 'natural',
    pony: 'sdxl',
    animagine: 'sdxl'
};

const DEFAULT_TYPE = 'sd15';

module.exports = {
    DEFAULT_TYPE,

    /** 別名を正規化して系統名を返す（未知の値は null） */
    normalize(type) {
        const t = String(type || DEFAULT_TYPE).trim().toLowerCase();
        const name = ALIASES[t] || t;
        return PROFILES[name] ? name : null;
    },

    /** プロファイルを返す（未知の系統は sd15 扱い） */
    get(type) {
        const name = this.normalize(type) || DEFAULT_TYPE;
        return { name, ...PROFILES[name] };
    },

    /** 系統が存在するか */
    has(type) {
        return this.normalize(type) !== null;
    },

    /** UI 向けの一覧（value を付与して配列化） */
    list() {
        return Object.keys(PROFILES).map(name => {
            const p = PROFILES[name];
            return {
                value: name,
                label: p.label,
                badge: p.badge,
                badgeColor: p.badgeColor,
                desc: p.desc,
                family: p.family,
                negativeSupported: p.negativeSupported,
                promptLangs: p.promptLangs,
                defaults: p.defaults
            };
        });
    }
};
