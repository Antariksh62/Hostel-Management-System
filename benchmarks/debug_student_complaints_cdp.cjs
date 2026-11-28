const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require(path.resolve(__dirname, '../backend/node_modules/ws'));

async function debugStudent() {
    const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
        '--headless=new',
        '--remote-debugging-port=9222',
        '--user-data-dir=C:\\Windows\\Temp\\chrome-debug-student-complaints',
        '--no-sandbox',
        '--disable-gpu'
    ]);

    await new Promise(r => setTimeout(r, 2000));
    try {
        const v = await fetch('http://127.0.0.1:9222/json/version').then(r => r.json());
        const ws = new WebSocket(v.webSocketDebuggerUrl);
        let id = 1;
        const send = (m, p = {}) => new Promise(res => {
            const msgId = id++;
            const l = (msg) => {
                const d = JSON.parse(msg.data);
                if (d.id === msgId) {
                    ws.removeEventListener('message', l);
                    res(d.result);
                }
            };
            ws.addEventListener('message', l);
            ws.send(JSON.stringify({ id: msgId, method: m, params: p }));
        });

        await new Promise(r => ws.onopen = r);
        const t = await send('Target.createTarget', { url: 'http://localhost:5173/login' });
        const s = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true });

        const sendT = (m, p = {}) => send('Target.sendMessageToTarget', {
            sessionId: s.sessionId,
            message: JSON.stringify({ id: id++, method: m, params: p })
        });

        const evalExpr = (expr) => new Promise(res => {
            const reqId = id++;
            const l = (msg) => {
                const d = JSON.parse(msg.data);
                if (d.method === 'Target.receivedMessageFromTarget' && d.params?.sessionId === s.sessionId) {
                    const inner = JSON.parse(d.params.message);
                    if (inner.id === reqId) {
                        ws.removeEventListener('message', l);
                        res(inner.result?.result?.value);
                    }
                }
            };
            ws.addEventListener('message', l);
            ws.send(JSON.stringify({
                id: reqId,
                sessionId: s.sessionId,
                method: 'Runtime.evaluate',
                params: { expression: expr, returnByValue: true, awaitPromise: true }
            }));
        });

        await sendT('Page.enable');
        await sendT('Runtime.enable');
        await new Promise(r => setTimeout(r, 1500));

        // 1. Send OTP
        console.log('Sending OTP...');
        await evalExpr(`
            (async () => {
                const studentTab = Array.from(document.querySelectorAll('button, [role="tab"]')).find(el => el.innerText.match(/student/i));
                if (studentTab) studentTab.click();
                const emailInput = document.querySelector('input[type="email"]');
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
                setter.call(emailInput, 'student.resident@ms.pict.edu');
                emailInput.dispatchEvent(new Event('input', { bubbles: true }));
                const btn = document.querySelector('button[type="submit"]');
                if (btn) btn.click();
            })()
        `);

        await new Promise(r => setTimeout(r, 2500));

        // 2. Fetch OTP and verify
        const otpCheck = await evalExpr(`
            (() => {
                const m = document.body.innerText.match(/Dev OTP:\\s*([0-9]{6})/i);
                return m ? m[1] : null;
            })()
        `);
        console.log('OTP found:', otpCheck);

        await evalExpr(`
            (async () => {
                const otpInput = document.querySelector('input[autocomplete="one-time-code"]') || document.querySelector('#otp') || document.querySelector('input[maxlength="6"]');
                if (otpInput) {
                    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
                    setter.call(otpInput, "${otpCheck}");
                    otpInput.dispatchEvent(new Event('input', { bubbles: true }));
                    otpInput.dispatchEvent(new Event('change', { bubbles: true }));
                }
                await new Promise(r => setTimeout(r, 400));
                const verifyBtn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.match(/verify/i));
                if (verifyBtn) verifyBtn.click();
            })()
        `);

        await new Promise(r => setTimeout(r, 3500));

        const postLoginState = await evalExpr(`({ url: window.location.href, text: document.body.innerText.slice(0, 200) })`);
        console.log('Post-login state:', postLoginState);

        // 3. Click Complaints link in navigation
        console.log('Clicking Complaints nav link...');
        const navResult = await evalExpr(`
            (() => {
                const link = Array.from(document.querySelectorAll('a')).find(a => a.href && a.href.includes('/complaints'));
                if (link) {
                    link.click();
                    return 'clicked link: ' + link.href;
                }
                return 'link not found, available links: ' + Array.from(document.querySelectorAll('a')).map(a => a.href).join(', ');
            })()
        `);
        console.log('Nav result:', navResult);

        await new Promise(r => setTimeout(r, 2000));

        const complaintsState = await evalExpr(`
            ({
                url: window.location.href,
                text: document.body.innerText.slice(0, 300),
                buttons: Array.from(document.querySelectorAll('button')).map(b => b.innerText.trim()).filter(Boolean),
                hasTitle: Boolean(document.querySelector('#title')),
                inputs: Array.from(document.querySelectorAll('input, textarea')).map(i => i.id || i.name || i.placeholder)
            })
        `);
        console.log('Complaints page state:', complaintsState);

        // 4. Click Report problem button
        console.log('Clicking Report button...');
        const clickReport = await evalExpr(`
            (() => {
                const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.match(/report|new complaint/i));
                if (btn) {
                    btn.click();
                    return 'Clicked button: ' + btn.innerText;
                }
                return 'No report button found';
            })()
        `);
        console.log('Click report result:', clickReport);

        await new Promise(r => setTimeout(r, 1500));

        const dialogState = await evalExpr(`
            ({
                dialog: Boolean(document.querySelector('[role="dialog"]')),
                hasTitle: Boolean(document.querySelector('#title')),
                hasDesc: Boolean(document.querySelector('#desc')),
                dialogText: document.querySelector('[role="dialog"]')?.innerText?.slice(0, 200)
            })
        `);
        console.log('Dialog state:', dialogState);

    } finally {
        chrome.kill();
    }
}

debugStudent().catch(console.error);
