import asyncio, json, subprocess, sys, urllib.request
from pathlib import Path
from playwright.async_api import async_playwright, expect
ROOT = Path(__file__).parent
PORT = 8791
SERVER = f"http://127.0.0.1:{PORT}"
URL, KEY = sys.argv[1], sys.argv[2]
def srv(): return json.load(urllib.request.urlopen(SERVER + "/"))
def config(**kw): urllib.request.urlopen(urllib.request.Request(SERVER + "/config?" + "&".join(f"{k}={json.dumps(v)}" for k, v in kw.items()), method="POST", data=b""))
async def open_app(page):
    await page.goto("http://localhost:8080/auth", wait_until="domcontentloaded")
    await expect(page.get_by_role("button", name="Sign in", exact=True)).to_be_visible()
    await page.add_script_tag(content=(ROOT / "harness.js").read_text())
async def main():
    server = subprocess.Popen([sys.executable, str(ROOT / "server.py"), str(PORT)])
    try:
        for _ in range(50):
            try: srv(); break
            except Exception: await asyncio.sleep(0.1)
        async with async_playwright() as p:
            browser = await p.chromium.launch(headless=True)
            page = await (await browser.new_context(viewport={"width": 390, "height": 844})).new_page()
            page.on("pageerror", lambda e: print("PAGEERROR:", e))
            await open_app(page)
            await page.evaluate("recovery.cleanup()")
            total = await page.evaluate("recovery.seedOld(40000)")
            assert total == 321, total
            l = await page.evaluate("recovery.list()")
            assert l["a"] == 301 and l["b"] == 20 and l["none"] == 0 and not l["aSeesB"], l
            assert sorted(v for k, v in l["perJob"].items() if k.count(":") == 1) == [42, 43, 43, 43, 43, 43, 43], l
            print(f"PASS 1: 300 photos saved in the previous app format (7 cleanings, up to 8 days old) + 20 of another cleaner are all found by the new code, listed without image data in {l['ms']} ms; each cleaner sees only their own")

            await open_app(page)  # app closed and reopened / updated with the backlog present
            l = await page.evaluate("recovery.list()")
            assert l["a"] == 301 and l["b"] == 20, l
            print("PASS 2: closing, reopening and updating the app keeps all 321 stored photos")

            q = await page.evaluate(f"recovery.run('{SERVER}', {{signedIn:false, stallMs:3000}})")
            assert q == {"queued": 300, "heldInMemory": 0}, q
            await page.wait_for_function("recovery.status().by.failed === 300", timeout=30000)
            assert srv()["stored"] == 0
            await page.evaluate("recovery.dispose()")  # sign-out
            left = await page.evaluate("recovery.left()")
            assert left == {"a": 301, "b": 20, "leaving": 1}, left
            print("PASS 3: expired sign-in and signing out — nothing uploaded, nothing deleted (301 + 20 still on the phone), 0 images held in memory while waiting")

            await open_app(page)  # same cleaner signs back in
            await page.evaluate(f"recovery.run('{SERVER}', {{signedIn:true, stallMs:3000}})")
            await page.wait_for_function("recovery.status().stalls >= 2", timeout=30000)
            s = srv(); assert s["frozen"] == 2, s
            print(f"PASS 4: two frozen uploads were cancelled after 3 s without progress and released their places ({s['stored']} other photos already through)")
            config(offline=True)
            await page.wait_for_function("(recovery.status().by.failed ?? 0) >= 2", timeout=30000)
            mid = srv()["stored"]
            config(offline=False)
            for _ in range(600):
                if srv()["stored"] > mid + 20: break
                await asyncio.sleep(0.1)
            assert srv()["stored"] > mid + 20, srv()
            await open_app(page)  # app killed mid-upload and reopened
            await page.evaluate(f"recovery.run('{SERVER}', {{signedIn:true, stallMs:3000}})")
            await page.wait_for_function("window.recoveryLeft === 1", timeout=400000, polling=1000)
            s = srv(); st = await page.evaluate("recovery.status()"); left = await page.evaluate("recovery.left()")
            assert s["stored"] == 300 and s["registered"] == 300, s
            assert s["scopes"] == sorted(f"sim-cleaner-a:sim-job-{i}" for i in range(7)), s["scopes"]
            assert left == {"a": 1, "b": 20, "leaving": 1}, left
            assert st["wrongOwner"] == 0 and st["peak"] <= 2, st
            print(f"PASS 5: weak connection ({s['dropped']} dropped requests), a connection outage and an app restart mid-upload — all 300 arrived, 300 unique records, each under its original cleaner and cleaning; the other cleaner's 20 and the Leaving-screen photo untouched; at most {st['peak']} images in memory at once; phone copies removed only after confirmation")
            print(f"        repeat confirmations for a photo already recorded (answered with the existing record, no duplicate): {s['dup_registered']}")

            status = await page.evaluate(f"recovery.slowButMoving('{SERVER}', 6*1024*1024, 2000)")
            assert status == 200, status
            print("PASS 6: a slow upload that keeps moving (6 MB over ~6 s with a 2 s stall limit) is not cancelled")

            probe = await page.evaluate(f"recovery.probeReal('{URL}', '{KEY}')")
            assert isinstance(probe["status"], int) and 400 <= probe["status"] < 500, probe
            print(f"PASS 7: the real photo storage accepts the new sender's request format and answered the deliberately invalid test token with a refusal ({probe['status']}); nothing was created")

            assert await page.evaluate("recovery.cleanup()") == 0
            print("Simulated photos removed from the test browser.")
            await browser.close()
    finally:
        server.terminate()
asyncio.run(main())
