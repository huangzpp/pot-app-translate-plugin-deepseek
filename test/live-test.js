/**
 * 真实接口联调（会消耗 token）
 * 用法：
 *   Windows PowerShell:  $env:DEEPSEEK_API_KEY="sk-xxxx"; node test/live-test.js
 *   bash:                DEEPSEEK_API_KEY=sk-xxxx node test/live-test.js
 */
const path = require("path");
const plugin = require(path.join(__dirname, "..", "main.js"));

const KEY = process.env.DEEPSEEK_API_KEY;

if (!KEY) {
    console.error("请先设置环境变量 DEEPSEEK_API_KEY");
    process.exit(1);
}

/** 用 Node 的 fetch 模拟 pot 的 http 封装，返回 { ok, status, data } */
function makeUtils() {
    return {
        http: {
            async fetch(url, init) {
                const res = await fetch(url, {
                    method: init.method,
                    headers: init.headers,
                    body: JSON.stringify(init.body.payload)
                });
                let data;
                try { data = await res.json(); } catch (e) { data = null; }
                return { ok: res.ok, status: res.status, data };
            }
        }
    };
}

const CASES = [
    {
        name: "英译中（默认配置，思考关闭）",
        text: "The quick brown fox jumps over the lazy dog. This sentence contains every letter of the English alphabet.",
        from: "en",
        to: "zh",
        config: {}
    },
    {
        name: "中译英（v4-pro + 低强度思考）",
        text: "这个插件的核心改动是把模型名迁到了最新版本，并默认关闭了思考模式。",
        from: "zh_cn",
        to: "en",
        config: { model: "deepseek-v4-pro", thinking: "low" }
    },
    {
        name: "Markdown 结构保持",
        text: "# Title\n\n- first item\n- second item\n\n```js\nconst a = 1;\n```",
        from: "en",
        to: "zh",
        config: {}
    },
    {
        name: "长文本分段（>3000 字符）",
        text: ("Translation quality matters more than raw speed when you are reading a long document. ").repeat(60),
        from: "en",
        to: "zh",
        config: { chunkSize: "3000" }
    }
];

(async function main() {
    let fail = 0;
    for (const c of CASES) {
        const t0 = Date.now();
        try {
            const out = await plugin.translate(c.text, c.from, c.to, {
                config: Object.assign({ apiKey: KEY }, c.config),
                utils: makeUtils()
            });
            const ms = Date.now() - t0;
            console.log(`\n✓ ${c.name}  (${ms} ms, ${String(out).length} 字符)`);
            console.log("  " + String(out).replace(/\n/g, "\n  ").slice(0, 300));
        } catch (e) {
            fail++;
            console.log(`\n✗ ${c.name}`);
            console.log("  " + String(e).replace(/\n/g, "\n  "));
        }
    }
    console.log(fail === 0 ? "\n全部通过" : `\n${fail} 项失败`);
    if (fail > 0) process.exit(1);
})();
