/**
 * 本地测试：模拟 Pot 运行时环境，验证 main.js 的请求构造与容错。
 * 运行：node test/run-test.js
 */
const path = require("path");
const assert = require("assert");
const plugin = require(path.join(__dirname, "..", "main.js"));

let pass = 0;
let fail = 0;

function check(name, fn) {
    try {
        fn();
        pass++;
        console.log("  ✓ " + name);
    } catch (e) {
        fail++;
        console.log("  ✗ " + name + "\n      " + e.message);
    }
}

async function checkAsync(name, fn) {
    try {
        await fn();
        pass++;
        console.log("  ✓ " + name);
    } catch (e) {
        fail++;
        console.log("  ✗ " + name + "\n      " + e.message);
    }
}

/** 造一个假的 utils，记录每次请求 */
function mockUtils(handler) {
    const calls = [];
    return {
        calls,
        utils: {
            http: {
                async fetch(url, init) {
                    calls.push({ url, init });
                    return handler(url, init, calls.length);
                }
            }
        }
    };
}

function okReply(content) {
    return {
        ok: true,
        status: 200,
        data: {
            choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }],
            usage: { prompt_tokens: 10, completion_tokens: 20 }
        }
    };
}

(async function main() {
    console.log("\n[1] 请求构造");

    {
        const m = mockUtils(() => okReply("你好"));
        await checkAsync("默认配置：model=deepseek-flash、关闭思考、带 temperature", async () => {
            await plugin.translate("Hello", "en", "zh", {
                config: { apiKey: "sk-test", enablePhonetic: "false" },
                utils: m.utils
            });
            const body = m.calls[0].init.body.payload;
            assert.strictEqual(body.model, "deepseek-flash");
            assert.deepStrictEqual(body.thinking, { type: "disabled" });
            assert.strictEqual(body.temperature, 1.3);
            assert.strictEqual(body.reasoning_effort, undefined);
            assert.strictEqual(m.calls[0].init.headers.Authorization, "Bearer sk-test");
        });
    }

    {
        const m = mockUtils(() => okReply("你好"));
        await checkAsync("思考模式 high：带 reasoning_effort，且不发送 temperature", async () => {
            await plugin.translate("Hello", "en", "zh", {
                config: { apiKey: "sk-test", thinking: "high", enablePhonetic: "false" },
                utils: m.utils
            });
            const body = m.calls[0].init.body.payload;
            assert.deepStrictEqual(body.thinking, { type: "enabled" });
            assert.strictEqual(body.reasoning_effort, "high");
            assert.strictEqual(body.temperature, undefined);
        });
    }

    {
        const m = mockUtils(() => okReply("你好"));
        await checkAsync("customModel 覆盖 select 的模型", async () => {
            await plugin.translate("Hello", "en", "zh", {
                config: { apiKey: "sk-test", model: "deepseek-v4-pro", customModel: "deepseek-v9-preview" },
                utils: m.utils
            });
            assert.strictEqual(m.calls[0].init.body.payload.model, "deepseek-v9-preview");
        });
    }

    {
        const m = mockUtils(() => okReply("你好"));
        await checkAsync("temperature 非法值时回退 1.3", async () => {
            await plugin.translate("Hello", "en", "zh", {
                config: { apiKey: "sk-test", temperature: "abc", enablePhonetic: "false" },
                utils: m.utils
            });
            assert.strictEqual(m.calls[0].init.body.payload.temperature, 1.3);
        });
    }

    console.log("\n[2] 提示词");

    {
        const m = mockUtils(() => okReply("x"));
        await checkAsync("语言代码转自然语言名（zh_HANT → Traditional Chinese）", async () => {
            await plugin.translate("Hello", "en", "zh_HANT", {
                config: { apiKey: "sk-test" },
                utils: m.utils
            });
            const sys = m.calls[0].init.body.payload.messages[0].content;
            assert.ok(sys.includes("Traditional Chinese"), "系统提示词应含 Traditional Chinese");
            assert.ok(!/into zh\b/.test(sys), "不应出现裸语言代码");
        });
    }

    {
        const m = mockUtils(() => okReply("x"));
        await checkAsync("自定义提示词占位符替换", async () => {
            await plugin.translate("Hello", "en", "ja", {
                config: { apiKey: "sk-test", prompt: "只输出{target}译文，原文语言是{source}。" },
                utils: m.utils
            });
            const sys = m.calls[0].init.body.payload.messages[0].content;
            assert.strictEqual(sys, "只输出Japanese译文，原文语言是English。");
        });
    }

    {
        const m = mockUtils(() => okReply("x"));
        await checkAsync("detect 优先于 from 作为源语言", async () => {
            await plugin.translate("Hello", "auto", "zh", {
                config: { apiKey: "sk-test" },
                detect: "de",
                utils: m.utils
            });
            const sys = m.calls[0].init.body.payload.messages[0].content;
            assert.ok(sys.includes("German"));
        });
    }

    console.log("\n[3] 长文本分段");

    await checkAsync("3000 字以上自动分段并逐段回显", async () => {
        const para = "This is a sentence for testing the chunking behaviour. ";
        const longText = para.repeat(120); // ≈ 6900 字符
        const m = mockUtils(() => okReply("译文"));
        const seen = [];
        const out = await plugin.translate(longText, "en", "zh", {
            config: { apiKey: "sk-test", chunkSize: "3000" },
            utils: m.utils,
            setResult: (s) => seen.push(s)
        });
        assert.ok(m.calls.length >= 3, "应至少分 3 段，实际 " + m.calls.length);
        assert.strictEqual(seen.length, m.calls.length, "每段都应回显一次");
        assert.ok(out.length > 0);
    });

    await checkAsync("短文本不分段、不调用 setResult", async () => {
        const m = mockUtils(() => okReply("你好"));
        let called = false;
        await plugin.translate("Hello", "en", "zh", {
            config: { apiKey: "sk-test", enablePhonetic: "false" },
            utils: m.utils,
            setResult: () => { called = true; }
        });
        assert.strictEqual(m.calls.length, 1);
        assert.strictEqual(called, false);
    });

    await checkAsync("max_tokens 随文本长度增长，不再是固定 2000", async () => {
        const m = mockUtils(() => okReply("x"));
        await plugin.translate("a".repeat(2500), "en", "zh", {
            config: { apiKey: "sk-test" },
            utils: m.utils
        });
        const mt = m.calls[0].init.body.payload.max_tokens;
        assert.ok(mt > 2000, "max_tokens 应大于 2000，实际 " + mt);
        assert.ok(mt <= 65536);
    });

    await checkAsync("分段翻译后换行结构完整（段落不粘连）", async () => {
        const lines = [];
        for (let i = 0; i < 400; i++) {
            lines.push("Line " + i + ": the quick brown fox jumps over the lazy dog again and again.");
        }
        const text = lines.join("\n");
        // 模拟一个会保留行结构的模型
        const m = mockUtils((url, init) => {
            const core = init.body.payload.messages[1].content;
            return okReply(core.split("\n").map((l) => (l ? "译文" : "")).join("\n"));
        });
        const out = await plugin.translate(text, "en", "zh", {
            config: { apiKey: "sk-test", chunkSize: "2000" },
            utils: m.utils
        });
        const inNl = (text.match(/\n/g) || []).length;
        const outNl = (out.match(/\n/g) || []).length;
        assert.ok(m.calls.length > 1, "应发生分段");
        assert.strictEqual(outNl, inNl, `换行数应一致：原文 ${inNl}，译文 ${outNl}`);
    });

    console.log("\n[4] 端点解析");

    check("默认 base 拼 /chat/completions", () => {
        assert.strictEqual(plugin.resolveEndpoint(""), "https://api.deepseek.com/chat/completions");
    });
    check("缺协议自动补 https", () => {
        assert.strictEqual(plugin.resolveEndpoint("api.deepseek.com"), "https://api.deepseek.com/chat/completions");
    });
    check("带 /v1 后缀不重复拼", () => {
        assert.strictEqual(plugin.resolveEndpoint("https://proxy.example.com/v1"), "https://proxy.example.com/v1/chat/completions");
    });
    check("完整 URL 原样使用", () => {
        assert.strictEqual(
            plugin.resolveEndpoint("https://proxy.example.com/v1/chat/completions"),
            "https://proxy.example.com/v1/chat/completions"
        );
    });
    check("尾部斜杠清理", () => {
        assert.strictEqual(plugin.resolveEndpoint("https://api.deepseek.com/"), "https://api.deepseek.com/chat/completions");
    });

    console.log("\n[5] 容错与错误提示");

    await checkAsync("401 提示密钥问题", async () => {
        const m = mockUtils(() => ({ ok: false, status: 401, data: { error: { message: "invalid key" } } }));
        await assert.rejects(
            () => plugin.translate("Hi", "en", "zh", { config: { apiKey: "bad" }, utils: m.utils }),
            /密钥/
        );
    });

    await checkAsync("429 提示限流", async () => {
        const m = mockUtils(() => ({ ok: false, status: 429, data: {} }));
        await assert.rejects(
            () => plugin.translate("Hi", "en", "zh", { config: { apiKey: "k" }, utils: m.utils }),
            /频繁|并发/
        );
    });

    await checkAsync("data 为字符串时能解析 JSON", async () => {
        const m = mockUtils(() => ({
            ok: true,
            status: 200,
            data: JSON.stringify({ choices: [{ message: { content: " 你好 " } }] })
        }));
        const out = await plugin.translate("Hi", "en", "zh", { config: { apiKey: "k" }, utils: m.utils });
        assert.strictEqual(out, "你好");
    });

    await checkAsync("finish_reason=length 明确报截断", async () => {
        const m = mockUtils(() => ({
            ok: true,
            status: 200,
            data: { choices: [{ message: { content: "" }, finish_reason: "length" }] }
        }));
        await assert.rejects(
            () => plugin.translate("Hi", "en", "zh", { config: { apiKey: "k" }, utils: m.utils }),
            /截断/
        );
    });

    await checkAsync("只有 reasoning_content 时提示关闭思考模式", async () => {
        const m = mockUtils(() => ({
            ok: true,
            status: 200,
            data: { choices: [{ message: { content: "", reasoning_content: "thinking..." }, finish_reason: "stop" }] }
        }));
        await assert.rejects(
            () => plugin.translate("Hi", "en", "zh", { config: { apiKey: "k" }, utils: m.utils }),
            /思考模式/
        );
    });

    await checkAsync("缺少 apiKey 时给出中文引导", async () => {
        const m = mockUtils(() => okReply("x"));
        await assert.rejects(
            () => plugin.translate("Hi", "en", "zh", { config: {}, utils: m.utils }),
            /API 密钥/
        );
    });

    console.log("\n[6] 输出清洗");

    check("去掉整段包裹引号", () => {
        assert.strictEqual(plugin.cleanOutput('"Hello world"', "你好世界"), "Hello world");
    });
    check("原文自带引号时保留", () => {
        assert.strictEqual(plugin.cleanOutput('"Hello"', '"你好"'), '"Hello"');
    });
    check("中文书名号引号也能去", () => {
        assert.strictEqual(plugin.cleanOutput("\u300CHello\u300D", "你好"), "Hello");
    });

    console.log("\n[7] 兼容性");

    await checkAsync("回退到 utils.tauriFetch（老版 Pot）", async () => {
        let hit = 0;
        const utils = {
            async tauriFetch(url, init) {
                hit++;
                return okReply("ok");
            }
        };
        const out = await plugin.translate("Hi", "en", "zh", { config: { apiKey: "k", enablePhonetic: "false" }, utils });
        assert.strictEqual(hit, 1);
        assert.strictEqual(out, "ok");
    });

    console.log("\n[8] 英语单词音标与英/美发音");

    check("识别英文单词与短语边界", () => {
        assert.strictEqual(plugin.isEnglishWordOrPhrase("Orchestrator", "auto", "en"), true);
        assert.strictEqual(plugin.isEnglishWordOrPhrase("well-known", "en", "en"), true);
        assert.strictEqual(plugin.isEnglishWordOrPhrase("machine learning", "auto", "en"), true);
        assert.strictEqual(plugin.isEnglishWordOrPhrase("This is a full sentence.", "en", "en"), false);
        assert.strictEqual(plugin.isEnglishWordOrPhrase("编排器", "auto", "zh"), false);
    });

    await checkAsync("英文单词返回 pronunciations（英/美音标+音频）与 explanations", async () => {
        const m = mockUtils((url) => {
            if (url.includes("translate.googleapis.com")) {
                return { ok: true, status: 200, data: [0xff, 0xf3, 0x84, 0xc4] };
            }
            return okReply(JSON.stringify({
                uk: "/ˈɔːkɪstreɪtə(r)/",
                us: "/ˈɔːrkɪstreɪtər/",
                explanations: [{ trait: "n.", explains: ["编排器；协调器"] }],
                associations: ["复数 orchestrators"]
            }));
        });
        const out = await plugin.translate("Orchestrator", "auto", "zh", {
            config: { apiKey: "sk-test" },
            detect: "en",
            utils: m.utils
        });
        assert.strictEqual(typeof out, "object");
        assert.strictEqual(out.pronunciations.length, 2);
        assert.strictEqual(out.pronunciations[0].region, "英");
        assert.strictEqual(out.pronunciations[0].symbol, "/ˈɔːkɪstreɪtə(r)/");
        assert.deepStrictEqual(out.pronunciations[0].voice, [0xff, 0xf3, 0x84, 0xc4]);
        assert.strictEqual(out.pronunciations[1].region, "美");
        assert.strictEqual(out.pronunciations[1].symbol, "/ˈɔːrkɪstreɪtər/");
        assert.strictEqual(out.explanations[0].trait, "n.");
        assert.strictEqual(out.explanations[0].explains[0], "编排器；协调器");
    });

    console.log("\n----------------------------------------");
    console.log(`通过 ${pass} 项，失败 ${fail} 项`);
    if (fail > 0) process.exit(1);
})();
