/*
 * DeepSeek translation plugin for Pot (pot-app)
 *
 * Copyright (C) 2025 Tzulao55 <https://github.com/Tzulao55>
 * Copyright (C) 2026 huangzpp <https://github.com/huangzpp>
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 *
 * SPDX-License-Identifier: GPL-3.0-only
 */

/**
 * DeepSeek 翻译插件 for Pot (pot-app)
 * ---------------------------------------------------------------
 * 二次开发版 v2.0.0 —— 适配 DeepSeek V4.1-Flash / V4-Pro
 *
 * 本文件由 Tzulao55 的原版 (2025-01) 修改而来，
 * 修改内容见 README 的「相比原版改了什么」一节。
 *
 * 相比原版 (2025-01) 的主要改动：
 *  1. 模型名迁移：deepseek-chat / deepseek-reasoner 已于 2026-07-24 停用，
 *     改为 deepseek-flash（默认）/ deepseek-v4-pro，并支持自定义模型名。
 *  2. 思考模式：新模型默认开启 thinking，翻译场景会先吐一大段思维链。
 *     本插件默认显式关闭（thinking.type = disabled），可手动开启并选推理强度。
 *  3. 参数按官方规范裁剪：思考模式下不发送 temperature / penalties（发了也不生效）；
 *     非思考模式才发 temperature。
 *  4. max_tokens 动态计算，替代原版硬编码 2000，长文不再被截断。
 *  5. 长文本自动分段翻译，并逐段回显（setResult），体验接近流式。
 *  6. 语言代码转自然语言名，提示词不再出现 "Translate into zh" 这种生硬指令。
 *  7. 自定义 API Base（官方 / 中转 / 私有部署）与自定义提示词。
 *  8. 错误分类提示（401/402/429/5xx），不再只丢一坨 JSON。
 */

var PLUGIN_VERSION = "2.1.0";

var DEFAULT_API_BASE = "https://api.deepseek.com";
var DEFAULT_MODEL = "deepseek-flash";
var DEFAULT_CHUNK_SIZE = 3000;
var MAX_OUTPUT_TOKENS = 65536;

/* ------------------------------------------------------------------ *
 * 语言代码 -> 自然语言名
 * pot 传入的是 info.json 中 language 映射后的值（如 zh_HANT / pt / no）
 * ------------------------------------------------------------------ */
var LANG_NAMES = {
    zh: "Simplified Chinese",
    zh_cn: "Simplified Chinese",
    zh_hans: "Simplified Chinese",
    zh_hant: "Traditional Chinese",
    zh_tw: "Traditional Chinese",
    zh_hk: "Traditional Chinese (Hong Kong)",
    en: "English",
    ja: "Japanese",
    ko: "Korean",
    fr: "French",
    es: "Spanish",
    ru: "Russian",
    de: "German",
    it: "Italian",
    tr: "Turkish",
    pt: "Portuguese",
    pt_pt: "European Portuguese",
    pt_br: "Brazilian Portuguese",
    vi: "Vietnamese",
    id: "Indonesian",
    th: "Thai",
    ms: "Malay",
    ar: "Arabic",
    hi: "Hindi",
    mn: "Mongolian",
    km: "Khmer",
    no: "Norwegian",
    nb_no: "Norwegian Bokmal",
    nn_no: "Norwegian Nynorsk",
    fa: "Persian",
    nl: "Dutch",
    pl: "Polish",
    sv: "Swedish",
    da: "Danish",
    fi: "Finnish",
    cs: "Czech",
    el: "Greek",
    he: "Hebrew",
    hu: "Hungarian",
    ro: "Romanian",
    uk: "Ukrainian",
    bg: "Bulgarian",
    sk: "Slovak",
    sl: "Slovenian",
    hr: "Croatian",
    sr: "Serbian",
    lt: "Lithuanian",
    lv: "Latvian",
    et: "Estonian",
    ca: "Catalan",
    tl: "Filipino",
    fil: "Filipino",
    my: "Burmese",
    lo: "Lao",
    ne: "Nepali",
    si: "Sinhala",
    ur: "Urdu",
    bn: "Bengali",
    ta: "Tamil",
    te: "Telugu",
    sw: "Swahili",
    af: "Afrikaans",
    sq: "Albanian",
    hy: "Armenian",
    az: "Azerbaijani",
    be: "Belarusian",
    bs: "Bosnian",
    eu: "Basque",
    gl: "Galician",
    ka: "Georgian",
    kk: "Kazakh",
    ky: "Kyrgyz",
    mk: "Macedonian",
    mt: "Maltese",
    ps: "Pashto",
    tg: "Tajik",
    tk: "Turkmen",
    uz: "Uzbek",
    cy: "Welsh",
    ga: "Irish",
    is: "Icelandic",
    lb: "Luxembourgish",
    so: "Somali",
    yo: "Yoruba",
    zu: "Zulu",
    am: "Amharic",
    ha: "Hausa",
    jv: "Javanese",
    su: "Sundanese",
    ceb: "Cebuano",
    eo: "Esperanto",
    la: "Latin"
};

function langName(code) {
    if (code === undefined || code === null) return "";
    var raw = String(code).trim();
    if (!raw || raw.toLowerCase() === "auto") return "";
    var hit = LANG_NAMES[raw] || LANG_NAMES[raw.toLowerCase()];
    return hit || raw;
}

/* ------------------------------------------------------------------ *
 * 请求工具
 * ------------------------------------------------------------------ */

/**
 * pot 的 http.fetch 返回 { ok, status, data } 而非标准 Response。
 * 兼容 utils.http.fetch / utils.tauriFetch / 原生 fetch 三种情况。
 */
function getFetch(utils) {
    if (utils && utils.http && typeof utils.http.fetch === "function") {
        return function (url, init) { return utils.http.fetch(url, init); };
    }
    if (utils && typeof utils.tauriFetch === "function") {
        return utils.tauriFetch;
    }
    if (typeof fetch === "function") {
        return fetch;
    }
    throw new Error("当前 Pot 版本不提供网络请求能力，请升级 Pot 后重试");
}

function buildRequestInit(payload, apiKey) {
    return {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + apiKey
        },
        // pot 的 http 封装约定：body 用 { type, payload }
        body: { type: "Json", payload: payload }
    };
}

async function unwrapResponse(res) {
    if (res === undefined || res === null) {
        return { ok: false, status: 0, data: null };
    }
    // pot 封装：{ ok, status, data }
    if (typeof res === "object" && typeof res.ok === "boolean") {
        var data = res.data;
        if (typeof data === "string") {
            try { data = JSON.parse(data); } catch (e) { /* 保留原字符串 */ }
        }
        return { ok: res.ok, status: res.status, data: data };
    }
    // 标准 Response
    if (typeof res.json === "function") {
        var body = null;
        try { body = await res.json(); } catch (e) { body = null; }
        return { ok: !!res.ok, status: res.status, data: body };
    }
    return { ok: true, status: 200, data: res };
}

function pickMessage(data) {
    if (!data) return "";
    if (typeof data === "string") return data.slice(0, 300);
    if (data.error) {
        if (typeof data.error === "string") return data.error;
        if (data.error.message) return data.error.message;
    }
    if (data.message) return String(data.message);
    try { return JSON.stringify(data).slice(0, 300); } catch (e) { return ""; }
}

function describeHttpError(status, data) {
    var detail = pickMessage(data);
    var hint;
    if (status === 401) {
        hint = "API 密钥无效或已失效，请到 platform.deepseek.com 检查";
    } else if (status === 402) {
        hint = "账户余额不足，请充值后重试";
    } else if (status === 403) {
        hint = "无权访问该模型，请确认账户已开通对应权限";
    } else if (status === 404) {
        hint = "接口地址或模型名不存在，请检查 API 地址 / 模型选择";
    } else if (status === 422) {
        hint = "请求参数不合法";
    } else if (status === 429) {
        hint = "请求过于频繁或并发超限，请稍后重试";
    } else if (status === 503) {
        hint = "服务端繁忙，请稍后重试";
    } else if (status >= 500) {
        hint = "DeepSeek 服务端错误，请稍后重试";
    } else {
        hint = "请求失败";
    }
    return hint + "（HTTP " + status + "）" + (detail ? "\n" + detail : "");
}

/* ------------------------------------------------------------------ *
 * 端点解析：允许用户填 api.deepseek.com / https://xxx/v1 / 完整 URL
 * ------------------------------------------------------------------ */
function resolveEndpoint(apiBase) {
    var base = (apiBase || "").trim();
    if (!base) base = DEFAULT_API_BASE;
    if (!/^https?:\/\//i.test(base)) {
        base = "https://" + base;
    }
    base = base.replace(/\/+$/, "");
    if (/\/chat\/completions$/i.test(base)) return base;
    if (/\/v\d+$/i.test(base)) return base + "/chat/completions";
    return base + "/chat/completions";
}

/* ------------------------------------------------------------------ *
 * 文本分段
 * ------------------------------------------------------------------ */
function hardSplit(str, limit) {
    var out = [];
    for (var i = 0; i < str.length; i += limit) {
        out.push(str.slice(i, i + limit));
    }
    return out;
}

function splitBySentence(str, limit) {
    var pieces = str.match(/[^.!?。！？；;\n]+[.!?。！？；;\n]*/g);
    if (!pieces) return hardSplit(str, limit);
    var out = [];
    var buf = "";
    for (var i = 0; i < pieces.length; i++) {
        var p = pieces[i];
        if (p.length > limit) {
            if (buf) { out.push(buf); buf = ""; }
            var subs = hardSplit(p, limit);
            for (var j = 0; j < subs.length; j++) out.push(subs[j]);
            continue;
        }
        if (buf.length + p.length > limit && buf) {
            out.push(buf);
            buf = p;
        } else {
            buf += p;
        }
    }
    if (buf) out.push(buf);
    return out;
}

/**
 * 按行优先切分（保留换行），单行超限再按句切，句子超限硬切。
 * 这样能最大限度保住段落结构与 Markdown 列表。
 */
function splitText(text, limit) {
    var size = parseInt(limit, 10);
    if (!size || size < 200) size = DEFAULT_CHUNK_SIZE;
    if (text.length <= size) return [text];

    var rawLines = text.split("\n");
    var chunks = [];
    var buf = "";

    for (var i = 0; i < rawLines.length; i++) {
        var line = rawLines[i] + (i < rawLines.length - 1 ? "\n" : "");
        if (line.length > size) {
            if (buf) { chunks.push(buf); buf = ""; }
            var subs = splitBySentence(line, size);
            for (var k = 0; k < subs.length; k++) chunks.push(subs[k]);
            continue;
        }
        if (buf.length + line.length > size && buf) {
            chunks.push(buf);
            buf = line;
        } else {
            buf += line;
        }
    }
    if (buf) chunks.push(buf);
    return chunks;
}

/* ------------------------------------------------------------------ *
 * 提示词
 * ------------------------------------------------------------------ */
function buildSystemPrompt(target, source, custom) {
    if (custom && String(custom).trim()) {
        return String(custom).trim()
            .replace(/\{target\}/g, target || "the target language")
            .replace(/\{source\}/g, source || "the source language");
    }

    var lines = [
        "You are a professional translation engine. Translate the user's text into " + target + "."
    ];
    if (source) {
        lines.push("The source language is " + source + ".");
    }
    lines.push(
        "Rules:",
        "1. Output ONLY the translated text. Never add explanations, notes, prefixes, labels, or quotation marks around the result.",
        "2. Preserve the original structure exactly: line breaks, blank lines, list markers, Markdown syntax, code, URLs, numbers, and placeholders must stay in place.",
        "3. Translate idiomatically the way a native speaker of " + target + " would write; avoid stiff, word-for-word machine translation.",
        "4. Do not add, omit, summarize, or interpret content. Do not answer questions found in the text — translate them.",
        "5. Keep proper nouns and technical terms accurate; use the conventional " + target + " form when one exists.",
        "6. If the text is already in " + target + ", return it unchanged."
    );
    return lines.join("\n");
}

/** 去掉模型自作主张加上的整段包裹引号（原文本身有引号时不动） */
function cleanOutput(out, source) {
    var s = String(out == null ? "" : out).trim();
    if (!s) return s;
    var pairs = [
        ['"', '"'],
        ["\u201C", "\u201D"],
        ["\u300C", "\u300D"],
        ["'", "'"]
    ];
    for (var i = 0; i < pairs.length; i++) {
        var a = pairs[i][0];
        var b = pairs[i][1];
        if (s.length > 1 && s.charAt(0) === a && s.charAt(s.length - 1) === b) {
            var srcHead = String(source == null ? "" : source).trim().charAt(0);
            if (srcHead !== a && srcHead !== "\u201C" && srcHead !== "\u300C") {
                s = s.slice(a.length, s.length - b.length).trim();
                break;
            }
        }
    }
    return s;
}

/* ------------------------------------------------------------------ *
 * 请求体构造
 * ------------------------------------------------------------------ */
function buildPayload(opts) {
    var payload = {
        model: opts.model,
        messages: [
            { role: "system", content: opts.systemPrompt },
            { role: "user", content: opts.text }
        ],
        max_tokens: opts.maxTokens,
        stream: false
    };

    if (opts.thinking && opts.thinking !== "disabled") {
        // 思考模式：显式开启，并可指定推理强度
        payload.thinking = { type: "enabled" };
        if (opts.thinking === "low" || opts.thinking === "high" || opts.thinking === "max") {
            payload.reasoning_effort = opts.thinking;
        }
        // 思考模式不支持 temperature / presence_penalty / frequency_penalty，
        // 官方说明"传入不报错但也不生效"，这里直接不传，避免误导。
    } else {
        // 新模型默认开启思考，翻译场景必须显式关闭
        payload.thinking = { type: "disabled" };
        if (typeof opts.temperature === "number" && isFinite(opts.temperature)) {
            payload.temperature = opts.temperature;
        }
    }
    return payload;
}

function estimateMaxTokens(chunk, thinking) {
    // 中文约 1 字 ≈ 1 token，输出通常不超过输入的 2 倍
    var base = Math.ceil(chunk.length * 2) + 1024;
    if (thinking) base += 8192; // 思维链也计入输出
    return Math.min(MAX_OUTPUT_TOKENS, Math.max(4096, base));
}

/* ------------------------------------------------------------------ *
 * 英语单词词典（IPA 音标 + Google TTS 英/美发音）
 * ------------------------------------------------------------------ */
var GOOGLE_TTS_ENDPOINT = "https://translate.googleapis.com/translate_tts";

function isEnglishWordOrPhrase(text, from, detect) {
    var trimmed = String(text == null ? "" : text).trim();
    if (!trimmed || trimmed.length > 45 || /[\r\n]/.test(trimmed)) {
        return false;
    }
    var src = (detect && detect !== "auto") ? String(detect).toLowerCase() : String(from || "auto").toLowerCase();
    if (src !== "en" && src !== "auto") {
        return false;
    }
    // 仅匹配英文单词或简短词组（最多 3 个词，允许连字符和撇号）
    if (!/^[A-Za-z][A-Za-z'\-]*(?:\s+[A-Za-z][A-Za-z'\-]*){0,2}$/.test(trimmed)) {
        return false;
    }
    return true;
}

function buildDictionaryPrompt(target) {
    return [
        "You are an authoritative bilingual English dictionary. Analyze the user's English word or short phrase and output ONLY a valid JSON object (no markdown fences, no extra text).",
        "Translate definitions into " + target + ".",
        "Required JSON schema:",
        "{",
        '  "uk": "/IPA_UK/",',
        '  "us": "/IPA_US/",',
        '  "explanations": [',
        '    { "trait": "n./v./adj./adv./prep./phrase.", "explains": ["main concise meaning in ' + target + '", "optional secondary meanings"] }',
        "  ],",
        '  "associations": ["optional inflections like plural/past/comparative in ' + target + '"]',
        "}",
        "Rules:",
        "1. Both uk and us must be standard IPA wrapped in slashes /.../.",
        "2. Group meanings by part of speech in explanations; keep explains[0] concise and accurate.",
        "3. If no inflections apply, set associations to []."
    ].join("\n");
}

function parseDictionaryJson(raw) {
    if (!raw || typeof raw !== "string") return null;
    var cleaned = raw.trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
    var start = cleaned.indexOf("{");
    var end = cleaned.lastIndexOf("}");
    if (start === -1 || end <= start) return null;
    try {
        var obj = JSON.parse(cleaned.slice(start, end + 1));
        if (!obj || typeof obj !== "object") return null;
        if (!Array.isArray(obj.explanations) || obj.explanations.length === 0) return null;
        return obj;
    } catch (e) {
        return null;
    }
}

async function fetchGoogleTtsVoice(fetchImpl, word, tl) {
    try {
        var res = await fetchImpl(GOOGLE_TTS_ENDPOINT, {
            method: "GET",
            query: {
                ie: "UTF-8",
                client: "tw-ob",
                tl: tl,
                ttsspeed: "1",
                total: "1",
                idx: "0",
                textlen: String(word.length),
                q: word
            },
            headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                "Referer": "https://translate.google.com/"
            },
            responseType: 3 // Tauri ResponseType.Binary
        });
        if (res && res.ok && res.data && res.data.length > 0) {
            return Array.from(res.data);
        }
    } catch (e) {
        // 音频拉取失败时静默降级，保证音标和释义仍正常显示
    }
    return "";
}

function buildDictResult(parsed, ukVoice, usVoice) {
    var pronunciations = [];
    var ukSymbol = parsed.uk ? String(parsed.uk).trim() : "";
    var usSymbol = parsed.us ? String(parsed.us).trim() : "";

    if (ukSymbol || (ukVoice && ukVoice.length > 0)) {
        pronunciations.push({
            region: "英",
            symbol: ukSymbol,
            voice: ukVoice || ""
        });
    }
    if (usSymbol || (usVoice && usVoice.length > 0)) {
        pronunciations.push({
            region: "美",
            symbol: usSymbol,
            voice: usVoice || ""
        });
    }

    var explanations = [];
    for (var i = 0; i < parsed.explanations.length; i++) {
        var item = parsed.explanations[i];
        if (!item || !Array.isArray(item.explains) || item.explains.length === 0) continue;
        var explains = [];
        for (var j = 0; j < item.explains.length; j++) {
            var exp = String(item.explains[j] == null ? "" : item.explains[j]).trim();
            if (exp) explains.push(exp);
        }
        if (explains.length > 0) {
            explanations.push({
                trait: String(item.trait == null ? "" : item.trait).trim(),
                explains: explains
            });
        }
    }

    if (explanations.length === 0) return null;

    var associations = [];
    if (Array.isArray(parsed.associations)) {
        for (var k = 0; k < parsed.associations.length; k++) {
            var assoc = String(parsed.associations[k] == null ? "" : parsed.associations[k]).trim();
            if (assoc) associations.push(assoc);
        }
    }

    return {
        pronunciations: pronunciations,
        explanations: explanations,
        associations: associations
    };
}

/* ------------------------------------------------------------------ *
 * 主函数
 * ------------------------------------------------------------------ */
async function translate(text, from, to, options) {
    var opts = options || {};
    var config = opts.config || {};
    var utils = opts.utils || {};
    var detect = opts.detect;
    var setResult = opts.setResult;

    var apiKey = String(config.apiKey == null ? "" : config.apiKey).trim();
    if (!apiKey) {
        throw "未配置 API 密钥。请在 Pot 的 服务设置 → DeepSeek 中填入 DeepSeek API Key。";
    }

    var customModel = String(config.customModel == null ? "" : config.customModel).trim();
    var model = customModel || String(config.model == null ? "" : config.model).trim() || DEFAULT_MODEL;

    var thinking = String(config.thinking == null ? "" : config.thinking).trim() || "disabled";

    var temperature = parseFloat(config.temperature);
    if (!isFinite(temperature) || temperature < 0 || temperature > 2) {
        temperature = 1.3; // 官方对翻译场景的推荐值
    }

    var chunkSize = parseInt(config.chunkSize, 10);

    var target = langName(to) || "English";
    var sourceCode = (detect && detect !== "auto") ? detect : from;
    var source = langName(sourceCode);

    var endpoint = resolveEndpoint(config.apiBase);
    var fetchImpl = getFetch(utils);

    // 英语单词/短语模式：未关闭音标开关且未配置自定义提示词时，并发获取 IPA 音标释义与 Google TTS 英/美发音
    var enablePhonetic = String(config.enablePhonetic == null ? "true" : config.enablePhonetic).trim() !== "false";
    var hasCustomPrompt = !!(config.prompt && String(config.prompt).trim());
    if (enablePhonetic && !hasCustomPrompt && isEnglishWordOrPhrase(text, from, detect)) {
        var word = String(text).trim();
        var dictPayload = buildPayload({
            model: model,
            systemPrompt: buildDictionaryPrompt(target),
            text: word,
            maxTokens: 1024,
            thinking: "disabled",
            temperature: 0.3
        });

        var dictPromise = fetchImpl(endpoint, buildRequestInit(dictPayload, apiKey))
            .then(unwrapResponse);
        var ukVoicePromise = fetchGoogleTtsVoice(fetchImpl, word, "en-GB");
        var usVoicePromise = fetchGoogleTtsVoice(fetchImpl, word, "en-US");

        var settled = await Promise.all([dictPromise, ukVoicePromise, usVoicePromise]);
        var dictRes = settled[0];
        var ukVoice = settled[1];
        var usVoice = settled[2];

        if (!dictRes.ok) {
            throw describeHttpError(dictRes.status, dictRes.data);
        }
        var dictChoice = dictRes.data && dictRes.data.choices && dictRes.data.choices[0];
        var dictContent = dictChoice && dictChoice.message && dictChoice.message.content;
        var parsedDict = parseDictionaryJson(dictContent);
        if (parsedDict) {
            var dictResult = buildDictResult(parsedDict, ukVoice, usVoice);
            if (dictResult) {
                return dictResult;
            }
        }
        // 若 JSON 解析失败，自动回退到标准文本翻译流程
    }

    var systemPrompt = buildSystemPrompt(target, source, config.prompt);
    var endpoint = resolveEndpoint(config.apiBase);
    var fetchImpl = getFetch(utils);

    var chunks = splitText(text, chunkSize);
    var useThinking = thinking !== "disabled";
    var accumulated = "";
    var isMulti = chunks.length > 1;

    for (var i = 0; i < chunks.length; i++) {
        var chunk = chunks[i];

        // 分离首尾空白（换行/缩进）：模型返回后要原样补回，
        // 否则分段翻译会把段落之间的换行吃掉，长文译文粘成一片。
        var leadMatch = chunk.match(/^\s*/);
        var tailMatch = chunk.match(/\s*$/);
        var lead = leadMatch ? leadMatch[0] : "";
        var tail = tailMatch ? tailMatch[0] : "";
        var core = chunk.slice(lead.length, chunk.length - tail.length);

        if (!core) {
            accumulated += chunk;
            continue;
        }

        var payload = buildPayload({
            model: model,
            systemPrompt: systemPrompt,
            text: core,
            maxTokens: estimateMaxTokens(core, useThinking),
            thinking: thinking,
            temperature: temperature
        });

        var res = await unwrapResponse(
            await fetchImpl(endpoint, buildRequestInit(payload, apiKey))
        );

        if (!res.ok) {
            throw describeHttpError(res.status, res.data);
        }

        var choice = res.data && res.data.choices && res.data.choices[0];
        if (!choice) {
            throw "接口返回异常：缺少 choices 字段\n" + pickMessage(res.data);
        }

        var message = choice.message || {};
        var content = message.content;

        if ((content === undefined || content === null || String(content).trim() === "")) {
            if (choice.finish_reason === "length") {
                throw "输出被截断（finish_reason=length），请调低分段字符数后重试。";
            }
            if (message.reasoning_content) {
                throw "模型只返回了思考内容而没有译文。请把「思考模式」设为关闭后重试。";
            }
            throw "接口返回了空译文。\n" + pickMessage(res.data);
        }

        accumulated += lead + cleanOutput(content, core) + tail;

        if (isMulti && typeof setResult === "function") {
            try { setResult(accumulated); } catch (e) { /* 老版本 Pot 可能不支持 */ }
        }
    }

    return accumulated;
}

/* 便于本地测试；Pot 运行时不存在 module，不会触发 */
if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        translate: translate,
        splitText: splitText,
        resolveEndpoint: resolveEndpoint,
        buildPayload: buildPayload,
        buildSystemPrompt: buildSystemPrompt,
        cleanOutput: cleanOutput,
        langName: langName,
        isEnglishWordOrPhrase: isEnglishWordOrPhrase,
        parseDictionaryJson: parseDictionaryJson,
        buildDictResult: buildDictResult,
        PLUGIN_VERSION: PLUGIN_VERSION
    };
}
