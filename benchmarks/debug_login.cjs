const { spawn } = require('child_process');

(async () => {
    const p = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
        '--headless=new',
        '--remote-debugging-port=9222',
        '--no-sandbox',
        '--disable-gpu',
        '--user-data-dir=C:\\Windows\\Temp\\diag-chrome-student'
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
        await new Promise(r => setTimeout(r, 2000));

        // Type email
        await send('Runtime.evaluate', {
            expression: `(() => {
                const input = document.querySelector("#email");
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
                setter.call(input, "student.resident@ms.pict.edu");
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
                const form = document.querySelector('form');
                form.querySelector('button[type="submit"]').click();
            })()`,
            awaitPromise: true
        });

        await new Promise(r => setTimeout(r, 3000));

        const r1 = await send('Runtime.evaluate', {
            expression: `({
                text: document.body.innerText.substring(0, 200),
                url: window.location.pathname
            })`,
            returnByValue: true
        });
        console.log('After OTP send:', r1.result?.result?.value);

        // Click Verify OTP
        await send('Runtime.evaluate', {
            expression: `(() => {
                const form = document.querySelector('form');
                const btn = form?.querySelector('button[type="submit"]');
                if (btn) btn.click();
            })()`,
            awaitPromise: true
        });

        await new Promise(r => setTimeout(r, 3500));

        const r2 = await send('Runtime.evaluate', {
            expression: `({
                text: document.body.innerText.substring(0, 200),
                url: window.location.pathname
            })`,
            returnByValue: true
        });
        console.log('After OTP verify:', r2.result?.result?.value);

    } finally {
        p.kill('SIGKILL');
        process.exit(0);
    }
})();
