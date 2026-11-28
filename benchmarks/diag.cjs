const { spawn } = require('child_process');

(async () => {
    const p = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
        '--headless=new',
        '--remote-debugging-port=9222',
        '--no-sandbox',
        '--disable-gpu',
        '--user-data-dir=C:\\Windows\\Temp\\diag-chrome-debug-' + Date.now()
    ]);
    await new Promise(r => setTimeout(r, 2000));
    try {
        const res = await fetch('http://127.0.0.1:9222/json/new?http://localhost:5173/login', { method: 'PUT' });
        const tab = await res.json();
        const ws = new WebSocket(tab.webSocketDebuggerUrl);
        await new Promise(r => ws.onopen = r);
        let id = 1;
        const send = (m, params = {}) => new Promise(resolve => {
            const i = id++;
            const handler = (e) => {
                const d = JSON.parse(e.data);
                if (d.id === i) {
                    ws.removeEventListener('message', handler);
                    resolve(d);
                }
            };
            ws.addEventListener('message', handler);
            ws.send(JSON.stringify({ id: i, method: m, params }));
        });
        await send('Page.enable');
        await send('Runtime.enable');
        await send('Network.enable');

        ws.addEventListener('message', (e) => {
            const msg = JSON.parse(e.data);
            if (msg.method === 'Runtime.consoleAPICalled') {
                console.log('CONSOLE:', msg.params.type, msg.params.args.map(a => a.value || a.description).join(' '));
            }
            if (msg.method === 'Network.responseReceived') {
                console.log('NET:', msg.params.response.status, msg.params.response.url);
            }
        });

        await new Promise(r => setTimeout(r, 1500));

        // Click student tab
        console.log('Clicking student tab...');
        await send('Runtime.evaluate', {
            expression: `(() => {
                const tabs = Array.from(document.querySelectorAll('button, [role="tab"]'));
                const studentTab = tabs.find(el => el.innerText.toLowerCase().includes("student"));
                if (studentTab) studentTab.click();
            })()`
        });
        await new Promise(r => setTimeout(r, 500));

        // Type email
        console.log('Typing email...');
        await send('Runtime.evaluate', {
            expression: `(() => {
                const el = document.querySelector("#email");
                const proto = window.HTMLInputElement.prototype;
                const d = Object.getOwnPropertyDescriptor(proto, "value");
                d.set.call(el, "student.resident@ms.pict.edu");
                el.dispatchEvent(new Event("input", { bubbles: true }));
                el.dispatchEvent(new Event("change", { bubbles: true }));
            })()`
        });
        await new Promise(r => setTimeout(r, 600));

        // Submit form
        console.log('Submitting email form...');
        await send('Runtime.evaluate', {
            expression: `(() => {
                const f = document.querySelector("form");
                const btn = f.querySelector("button[type='submit']");
                btn.click();
            })()`
        });

        // Wait for Verify OTP button to appear
        console.log('Waiting for verify button...');
        for (let i = 0; i < 20; i++) {
            const hasVerify = await send('Runtime.evaluate', {
                expression: `Boolean(Array.from(document.querySelectorAll('button')).find(b => b.innerText.match(/verify/i)))`,
                returnByValue: true
            });
            if (hasVerify.result?.result?.value) {
                console.log('Verify button appeared at attempt ' + i);
                break;
            }
            await new Promise(r => setTimeout(r, 300));
        }

        await new Promise(r => setTimeout(r, 500));

        // Click verify OTP
        console.log('Clicking verify OTP...');
        await send('Runtime.evaluate', {
            expression: `(() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const verifyBtn = btns.find(b => b.innerText.match(/verify/i));
                if (verifyBtn) {
                    console.log("Found verify button: " + verifyBtn.innerText + " disabled: " + verifyBtn.disabled);
                    verifyBtn.click();
                } else {
                    console.log("No verify button found!");
                }
            })()`
        });
        await new Promise(r => setTimeout(r, 3500));

        const bodyAfterVerify = await send('Runtime.evaluate', {
            expression: '({ url: window.location.pathname, text: document.body.innerText.slice(0, 400) })',
            returnByValue: true
        });
        console.log('FINAL STATE:', bodyAfterVerify.result?.result?.value);

    } finally {
        p.kill('SIGKILL');
        process.exit(0);
    }
})();
