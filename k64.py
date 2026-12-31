"""Windows desktop entry point. No local web server, CDN or remote analysis."""
import base64, json, os, sys, tempfile, threading, time
from pathlib import Path
import chess, webview
from analysis import ASSETS, preview
from library import Archive

class Bridge:
    def __init__(self,archive):
        self._archive=archive

    def call(self,op,args):
        a=self._archive
        if op=='state':
            return dict(a.state, queued=len(a.jobs))
        if op=='accounts':
            return a.sync.settings()
        if op=='sync':
            return a.sync.start(*args)
        if op=='recent':
            with a.db() as db:
                row=db.execute('SELECT id FROM games ORDER BY played DESC,utc DESC,id DESC LIMIT 1').fetchone()
            return a.get(row[0] if row else 0)
        if op=='import':
            site,user,side,text,limit=args
            if a.state['importing']:
                return False
            files=[]
            if site=='File':
                files=webview.windows[0].create_file_dialog(webview.FileDialog.OPEN,allow_multiple=True,
                                             file_types=('Chess games (*.pgn;*.txt)',))
                if not files:
                    return False
                site='PGN'
            with a.lock:
                if a.state['importing']:
                    return False
                a.state.update(importing=True,message='Reading games…',single=None)
            threading.Thread(target=a.ingest,args=(site,user.strip(),side,text,limit,files),daemon=True).start()
            return True
        if op=='all':
            with a.db() as db:
                ids=db.execute('SELECT id FROM games WHERE level=0 ORDER BY played DESC,id DESC')
                for r in ids:
                    a.enqueue(r[0],batch=True)
            return True
        if op=='clear':
            with a.lock:
                a.jobs={k:v for k,v in a.jobs.items() if k==a.state['active']}
            return True
        if op=='legal':
            b=chess.Board(args[0])
            return [m.uci() for m in b.legal_moves]
        return {'coach':a.coach.inspect,'related':a.related,'stats':a.stats,'library':a.library,'game':a.get,'analyze':a.enqueue,
                'match':a.matches,'insights':a.insights,'preview':preview,'answer':a.answer}[op](*args)

def page():
    html=(ASSETS/'index.html').read_text(encoding='utf-8')
    pieces={p.stem:'data:image/svg+xml;base64,'+base64.b64encode(p.read_bytes()).decode()
            for p in ASSETS.glob('??.svg')}
    def bundle(*files):
        return '\n'.join((ASSETS/name).read_text(encoding='utf-8') for name in files)
    return html.replace('/*STYLE*/',bundle('style.css','rook.css','position.css','guide.css')).replace(
        '/*SCRIPT*/','const pieces='+json.dumps(pieces)+';\n'+bundle('rook.js','position.js','guide.js','app.js','accounts.js'))

if __name__=='__main__':
    testing='--smoke' in sys.argv
    folder=Path(tempfile.mkdtemp()) if testing else Path(os.environ['LOCALAPPDATA'])/'k64'
    legacy=folder.parent/'TempoChess'
    if not testing and not (folder/'games.sqlite3').exists() and (legacy/'games.sqlite3').exists():
        folder=legacy
    archive=Archive(folder)
    win=webview.create_window('k64  ·  Chess review',html=page(),js_api=Bridge(archive),width=1280,height=870,
        min_size=(950,680),hidden=testing,background_color='#101416')
    win.events.closed += archive.stop
    if testing:
        from smoke import smoke
        webview.start(smoke,(win,archive),gui='edgechromium',storage_path=str(folder/'WebView'))
        if not getattr(win,'smoke_passed',False):
            sys.exit(1)
    else:
        archive.sync.start(startup=True)
        webview.start(gui='edgechromium',storage_path=str(folder/'WebView'))
