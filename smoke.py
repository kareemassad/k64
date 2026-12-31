"""Exercise the packaged Windows UI in an isolated, hidden WebView2 window."""
import json, time, traceback, os
from pathlib import Path
from analysis import SAMPLE

def smoke(win,a):
    start=time.perf_counter()
    log=Path('smoke.log')
    log.write_text('starting\n')
    def report(x):
        with log.open('a',encoding='utf-8') as f:
            print(round(time.perf_counter()-start,3), x,file=f,flush=True)
    def wait(expr):
        t=time.monotonic()
        while time.monotonic()-t<15:
            if js(expr):
                return
            time.sleep(.09)
        raise Exception('timeout '+expr)
    def snap(name):
        from System import Action
        from System.IO import MemoryStream
        from Microsoft.Web.WebView2.Core import CoreWebView2CapturePreviewImageFormat as F
        control=win.native.browser.webview
        stream=MemoryStream()
        tasks=[]
        def capture():
            tasks.append(control.CoreWebView2.CapturePreviewAsync(F.Png,stream))
        def show_offscreen():
            win.native.Opacity=0
            win.native.ShowInTaskbar=False
            win.native.Show()
        control.Invoke(Action(show_offscreen))
        time.sleep(.3)
        control.Invoke(Action(capture))
        tasks[0].Wait(4000)
        Path(name+'.png').write_bytes(bytes(stream.ToArray()))
    js=win.evaluate_js
    try:
        win.events.loaded.wait(12)
        report('loaded')
        wait('window.ready===true')
        js("document.querySelector('#fetchGames').click()")
        wait("!!document.querySelector('#syncForm')")
        js("document.querySelector('#syncSave').click()")
        wait("!!document.querySelector('#syncError').textContent")
        js("document.querySelector('#ccName').value='invalid/name';document.querySelector('#syncSave').click()")
        wait("document.querySelector('#syncError').textContent.includes('Chess.com')")
        assert not a.sync.settings()
        js("document.querySelector('#modal').close()")
        report('sync setup passed')
        if os.environ.get('K64_TEST_START'):
            report('process to ready %.3fs' % (time.time()-float(os.environ['K64_TEST_START'])))
        report(js('[document.querySelectorAll(".sq").length,document.images.length,innerWidth,innerHeight]'))
        time.sleep(.35)
        try:
            snap('review')
        except Exception:
            report(traceback.format_exc())
        js("action('advance');action('advance');action('advance');true")
        assert js('ply')==15
        js("action('why');true")
        wait("!!document.querySelector('#matches')")
        assert js("context.facts[0].title")=='Discovered attack'
        js("select('e6');play('d5');true")
        wait("!!context.result")
        report(js("context.result.verdict"))
        assert js("context.result.lines[0].san")=='Qd8'
        snap('coach')
        js("action('line:0');true")
        wait("!!pv")
        assert js("pv.rows[0].uci")=='a5d8'
        js("action('next');action('exit');action('back');true")
        wait("context.ply===14 && !!context.facts")
        assert js("context.facts[0].arrow.join('')")=='d2a5'
        js("action('next');action('tab:Review');true")
        js("action('advance');action('demonstrate');true")
        wait("pv?.guided && pv.i>=1")
        assert js('pv.rows[0].san')=='Qd8'
        js("action('stopLine');action('reviewTry');true")
        wait('!!drill')
        for square in ['a5','d8']:
            js("""(()=>{const square=document.querySelector('[data-square="%s"]'), rect=square.getBoundingClientRect()
            for (const event of ['pointerdown','pointerup'])
                square.dispatchEvent(new PointerEvent(event,{bubbles:true,clientX:rect.x+12,clientY:rect.y+12}))})()""" % square)
        wait('drill.solved')
        report('solved lesson')
        js("action('advance');action('advance');true")
        assert js("guide.page==='done'&&guide.fixed.size===1")
        js("importForm();true")
        js("document.querySelector('#pgn').value="+json.dumps(SAMPLE.replace('k64 lesson','Test'))+";document.querySelector('#side').value='b';document.querySelector('[data-act=submit]').click()")
        wait("g.id===1 && screen==='Review'")
        wait("g.level===1")
        report('analyzed')
        a.ingest('PGN','','b',SAMPLE.replace('White"]','Visitor"]'),0)
        a.enqueue(2)
        wait("stats.done===2")
        js("action('ply:16');true")
        wait("!!document.querySelector('.archiveBtn')")
        assert js("guide.groups[0].kind")=='theme'
        js("document.querySelector('#toast').hidden=true;true")
        snap('guided')
        win.resize(950,680)
        time.sleep(.4)
        snap('compact')
        assert js("document.querySelector('.footActions').getBoundingClientRect().bottom<=document.querySelector('main').getBoundingClientRect().bottom+1")
        win.resize(1280,870)
        js("action('connections');action('visit:0:0');true")
        wait("g.id===2 && ply===16")
        js("action('return');true")
        wait("g.id===1 && ply===16")
        report('related roundtrip')
        js("action('nav:Patterns');true")
        wait("!!document.querySelector('[data-act^=drill]')")
        report(js("document.querySelector('main').innerText"))
        js("document.querySelector('[data-act^=drill]').click()")
        wait("!!drill")
        js("select('a5');play('d8');true")
        wait("drill.solved")
        report(a.stats())
        js("action('exit');action('why');true")
        wait("!!document.querySelector('#matches')")
        assert js("ply") == 15
        report(js("let t=performance.now(); for(let i=0;i<100;i++){tab='Review';jump(i%17);document.body.offsetHeight};(performance.now()-t)/100"))
        report('PASS')
        win.smoke_passed=True
    except Exception:
        report(traceback.format_exc())
        try:
            report(js("document.body.innerText"))
        except Exception:
            pass
    finally:
        win.destroy()
