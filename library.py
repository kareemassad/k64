"""Persistent archive, background analysis queue and network imports."""
import contextlib, datetime, hashlib, io, json, os, queue, re, sqlite3, threading, time, urllib.request
from pathlib import Path
import chess.pgn
from coaching import Coach, effect
from game_sync import GameSync
from analysis import ASSETS, BOOK, SAMPLE, parse, engine, preview, review, try_move

COLUMNS = 'id,white,black,played,opening,eco,result,source,side,level,errors'
def now():
    return datetime.date.today().isoformat()

def key(fen):
    return ' '.join(fen.split()[:4])

def remote_key(headers):
    link=headers.get('Link','')
    match=re.match(r'https?://(?:www\.)?chess\.com/game/(live|daily)/([\w-]+)',link)
    if match:
        return 'chess.com/'+match[1]+'/'+match[2]
    match=re.match(r'https?://lichess\.org/(?:game/)?([a-zA-Z0-9]{8})(?:[/?#]|$)',headers.get('Site',''))
    return 'lichess/'+match[1] if match else None

def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent':'k64/1.0 (local chess game review)'})
    return urllib.request.urlopen(req,timeout=60)

def online(site,user,limit):
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,40}',user):
        raise ValueError('Enter a valid username.')
    if site=='Lichess':
        url = f'https://lichess.org/api/games/user/{user}?clocks=true&opening=true&evals=false&perfType=bullet,blitz,rapid,classical,correspondence'
        with fetch(url+(f'&max={limit}' if limit else '')) as f:
            yield io.TextIOWrapper(f,encoding='utf-8-sig')
    elif site=='Chess.com':
        base = 'https://api.chess.com/pub/player/'+user.lower()+'/games/archives'
        with fetch(base) as f:
            archives = json.load(f)['archives']
        count = 0
        for url in reversed(archives):
            if not url.startswith('https://api.chess.com/pub/player/'):
                continue
            with fetch(url) as f:
                games = [x['pgn'] for x in reversed(json.load(f)['games']) if x.get('rules')=='chess' and x.get('pgn')]
            batch = games[:limit-count] if limit else games
            yield io.StringIO('\n\n'.join(batch))
            count += len(batch)
            if limit and count>=limit:
                break
            time.sleep(.45)

class Archive:
    def __init__(self, folder):
        folder.mkdir(parents=True, exist_ok=True)
        self.path = folder / 'games.sqlite3'
        self.pending = queue.PriorityQueue()
        self.jobs = {}
        self.lock = threading.Lock()
        self.sf_lock = threading.Lock()
        self.sf = None
        self.practice_sf = None
        self.state = dict(activity='', importing=False, message='', version=0, active=0)
        self.closing = False
        with self.db() as db:
            db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS games(
              id INTEGER PRIMARY KEY, fingerprint TEXT UNIQUE, white TEXT, black TEXT, played TEXT,
              opening TEXT, eco TEXT, result TEXT, source TEXT, side TEXT, level INTEGER DEFAULT 0,
              errors INTEGER DEFAULT 0, pgn TEXT, data TEXT);
            CREATE INDEX IF NOT EXISTS by_date ON games(played DESC,id DESC);
            CREATE INDEX IF NOT EXISTS by_level ON games(level);
            CREATE INDEX IF NOT EXISTS by_opening ON games(eco,side,result,level,errors);
            CREATE INDEX IF NOT EXISTS opening_family ON games(substr(opening,1,instr(opening||':',':')-1),played DESC);
            CREATE INDEX IF NOT EXISTS listing ON games(played DESC,id DESC,white,black,opening,eco,result,source,side,level,errors);
            CREATE TABLE IF NOT EXISTS positions(pos TEXT,game INTEGER,ply INTEGER);
            CREATE INDEX IF NOT EXISTS pos_idx ON positions(pos,game);
            CREATE TABLE IF NOT EXISTS drills(game INTEGER,ply INTEGER,theme TEXT,dropby REAL,
              due TEXT DEFAULT '',box INTEGER DEFAULT 0,PRIMARY KEY(game,ply));
            CREATE INDEX IF NOT EXISTS themes ON drills(theme,dropby DESC);
            CREATE TABLE IF NOT EXISTS attempts(day TEXT,game INTEGER,ply INTEGER,correct INTEGER,
              PRIMARY KEY(day,game,ply));
            CREATE TABLE IF NOT EXISTS game_keys(remote TEXT PRIMARY KEY, game INTEGER);
            """)
            if 'utc' not in [row[1] for row in db.execute('PRAGMA table_info(games)')]:
                db.execute("ALTER TABLE games ADD COLUMN utc TEXT DEFAULT ''")
            db.execute('CREATE INDEX IF NOT EXISTS played_time ON games(played DESC,utc DESC,id DESC)')
        self.sample = dict(id=0,white='White',black='Black',side='b',result='*',played='',opening='Scandinavian Defense: Mieses Variation',
                           eco='B01',source='Lesson',level=2,errors=1,data=json.loads((ASSETS/'sample.json').read_text()))
        self.sync=GameSync(self,fetch)
        self.coach=Coach(self)
        threading.Thread(target=self.worker,daemon=True).start()

    @contextlib.contextmanager
    def db(self):
        with contextlib.closing(sqlite3.connect(self.path,timeout=20)) as db:
            db.row_factory=sqlite3.Row
            with db:
                yield db

    def store(self,db,g,site,user,side):
        h=g.headers
        if g.errors:
            return False
        board=g.board()
        if board.chess960 or type(board) is not chess.Board or not board.is_valid():
            return False
        moves = list(g.mainline_moves())
        if not moves:
            return False
        players = [h.get(c,'?') for c in ('White','Black')]
        if user:
            names = [x.strip().casefold() for x in user.split(',')]
            matches = [p.casefold() in names for p in players]
            if not any(matches):
                return False
            side='w' if matches[0] else 'b'
        played=h.get('UTCDate',h.get('Date','')).replace('.','-')
        if '?' in played:
            played=''
        remote=remote_key(h)
        if remote and db.execute('SELECT 1 FROM game_keys WHERE remote=?',(remote,)).fetchone():
            return False
        identity = [*players,played,h.get('UTCTime',''),board.fen(),*[m.uci() for m in moves]]
        digest = hashlib.sha256(json.dumps(identity).encode()).hexdigest()
        match=db.execute('SELECT id FROM games WHERE fingerprint=?',(digest,)).fetchone()
        if match:
            if remote:
                db.execute('INSERT INTO game_keys VALUES(?,?)',(remote,match[0]))
            return False
        rows,eco,opening=parse(g)
        cur=db.execute("""INSERT INTO games(fingerprint,white,black,played,opening,eco,result,source,side,pgn,data,utc)
                          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
                       (digest,*players,played,opening,eco,h.get('Result','*'),site,side,str(g),json.dumps(rows),h.get('UTCTime','')))
        if remote:
            db.execute('INSERT INTO game_keys VALUES(?,?)',(remote,cur.lastrowid))
        db.executemany('INSERT INTO positions VALUES(?,?,?)',((key(r['fen']),cur.lastrowid,r['ply']) for r in rows[1:]))
        return cur.lastrowid

    def ingest(self,site,user,side,text,limit,files=()):
        count=skips=0
        single=None
        try:
            if files:
                streams=(open(p,'r',encoding='utf-8-sig',errors='replace') for p in files)
            elif site=='PGN':
                streams=[io.StringIO(text.strip())]
            else:
                streams=online(site,user,limit)
            for f in streams:
                with f:
                    while not self.closing:
                        # Parse outside the write transaction to avoid blocking concurrent reviews.
                        batch=[]
                        for _ in range(40):
                            g=chess.pgn.read_game(f)
                            if g is None:
                                break
                            batch.append(g)
                        if not batch:
                            break
                        with self.db() as db:
                            for g in batch:
                                created=self.store(db,g,site,user,side)
                                if created:
                                    count+=1
                                    if count==1 and site=='PGN':
                                        single=created
                                else:
                                    skips+=1
                        self.state.update(version=self.state['version']+1,message=f'{count} added · {skips} skipped')
                if self.closing:
                    break
            self.state['message']=f'{count} added · {skips} skipped (duplicate, unmatched or invalid)'
        except Exception as e:
            self.state['message']=f'{count} imported. {str(e)[:180]}'
        finally:
            self.state.update(importing=False,version=self.state['version']+1,
                              single=single if count==1 else None)

    def enqueue(self,gid,deep=False,batch=False):
        if gid==0:
            return
        with self.lock:
            level=2 if deep else 1
            if self.jobs.get(gid,0)>=level and batch:
                return
            if gid==self.state['active'] and self.jobs.get(gid,0)>=level:
                return
            self.jobs[gid]=max(level,self.jobs.get(gid,0))
            self.pending.put((int(batch),time.monotonic(),gid))

    def worker(self):
        while True:
            _,_,gid=self.pending.get()
            if self.closing:
                return
            with self.lock:
                level=self.jobs.get(gid)
                if not level:
                    continue
                self.state.update(active=gid,activity='Starting Stockfish…')
            try:
                with self.db() as db:
                    row=db.execute('SELECT data,side,level FROM games WHERE id=?',(gid,)).fetchone()
                if row and row['level']<level:
                    def progress(i,n,verify=False):
                        if self.closing:
                            raise InterruptedError()
                        self.state['activity']=('Checking' if verify else 'Analyzing')+f' {i+1} / {n}'
                    if not self.sf:
                        self.sf=engine()
                    rows=review(self.sf,json.loads(row['data']),level==2,progress)
                    errors=[r for r in rows[1:] if r.get('theme') and r['checked'] and r['drop']>=10
                            and r['white']==(row['side']=='w') and rows[r['ply']-1]['pv']]
                    with self.db() as db:
                        db.execute('UPDATE games SET data=?,level=?,errors=? WHERE id=?',
                                   (json.dumps(rows),level,len(errors),gid))
                        prior={x['ply']:x for x in db.execute('SELECT * FROM drills WHERE game=?',(gid,))}
                        db.execute('DELETE FROM drills WHERE game=?',(gid,))
                        for r in errors:
                            old=prior.get(r['ply'])
                            db.execute('INSERT INTO drills VALUES(?,?,?,?,?,?)',
                                (gid,r['ply'],r['theme'],r['drop'],old['due'] if old else '',old['box'] if old else 0))
            except Exception as e:
                self.state['message']='Review interrupted. '+str(e)[:120]
                if self.sf:
                    self.sf.close()
                    self.sf=None
            finally:
                with self.lock:
                    if self.jobs.get(gid)==level:
                        self.jobs.pop(gid,None)
                    self.state.update(active=0,activity='',version=self.state['version']+1)

    def get(self,gid):
        if not gid:
            return self.sample
        with self.db() as db:
            g=dict(db.execute('SELECT '+COLUMNS+',data FROM games WHERE id=?',(gid,)).fetchone())
        g['data']=json.loads(g['data'])
        return g

    def library(self,q='',offset=0):
        with self.db() as db:
            query=' FROM games'
            args=[]
            if q.strip():
                query+=" WHERE (white||' '||black||' '||opening||' '||eco||' '||source||' '||played) LIKE ?"
                args=['%'+q.strip()+'%']
            count=db.execute('SELECT COUNT(*)'+query,args).fetchone()[0]
            games=db.execute('SELECT '+COLUMNS+query+' ORDER BY played DESC,utc DESC,id DESC LIMIT 50 OFFSET ?',(*args,offset))
            return dict(total=count,games=[dict(r) for r in games])

    def matches(self,fen,gid):
        with self.db() as db:
            return [dict(r) for r in db.execute("""SELECT game, min(ply) ply,white,black,side,played,result
              FROM positions JOIN games ON game=id WHERE pos=? AND game<>? GROUP BY game
              ORDER BY played DESC LIMIT 30""",(key(fen),gid))]

    def related(self,gid,ply):
        """Match the decision board, including transpositions. Never use a clock or result as a key."""
        g=self.get(gid)
        rows=g['data']
        if not 0<=ply<len(rows):
            raise ValueError('Move outside game')
        book=next((r['ply'] for r in reversed(rows[1:41]) if key(r['fen']) in BOOK),0)
        r=rows[ply]
        family=g['opening'].split(':')[0]
        # A recurrence needs a specific label from one of the player's own reviewed moves.
        tag=r.get('theme') if ply and r['white']==(g['side']=='w') and r.get('checked') and r.get('drop',0)>=10 else None
        if tag and (tag.endswith(' decision') or tag in ('Game over','Checkmate')):
            tag=None
        groups=[]
        with self.db() as db:
            def collect(kind,label,sql,params):
                agg=db.execute('SELECT count(*),sum(side=\'w\') FROM ('+sql+')',params).fetchone()
                if not agg[0]:
                    return
                found=db.execute('SELECT * FROM ('+sql+') ORDER BY played DESC, game DESC LIMIT 20',params)
                games=[]
                for x in found:
                    item=dict(x)
                    if kind=='position':
                        idx=item['ply']+1
                        item['reply']=db.execute('SELECT json_extract(data,?) FROM games WHERE id=?',
                                                (f'$[{idx}].san',item['game'])).fetchone()[0]
                    games.append(item)
                groups.append(dict(kind=kind,label=label,n=agg[0],white=agg[1],games=games))
            fields='g.id game,g.side,g.white,g.black,g.result,g.played,g.level'
            if ply:
                if tag:
                    collect('theme',tag,f"""SELECT {fields},min(d.ply) ply FROM drills d
                        JOIN games g ON g.id=d.game WHERE d.theme=? AND g.id<>? GROUP BY g.id""",(tag,gid))
                origin=ply-1 if r.get('drop',0)>=5 else ply
                if origin:
                    collect('position','Same position',f"""SELECT {fields},min(p.ply) ply FROM positions p
                        JOIN games g ON g.id=p.game WHERE p.pos=? AND p.game<>? GROUP BY p.game""",
                        (key(rows[origin]['fen']),gid))
            if family!='Unclassified opening' and (not ply or ply==book or not groups):
                collect('opening',family,f"""SELECT {fields},NULL ply FROM games g
                    WHERE substr(opening,1,instr(opening||':',':')-1)=? AND id<>?""",(family,gid))
        tip=''
        if ply and not r.get('note') and not r['san'].endswith('#'):
            b=chess.Board(rows[ply-1]['fen'])
            tip=effect(b,b.parse_uci(r['uci']))
        return dict(book=book,groups=groups,tip=tip)

    def insights(self,theme=''):
        with self.db() as db:
            group=[dict(r) for r in db.execute("""SELECT theme,count(*) n,count(distinct game) games
              FROM drills GROUP BY theme ORDER BY games DESC,n DESC""")]
            items=[dict(r) for r in db.execute("""SELECT d.*,white,black,played,side,opening
              FROM drills d JOIN games g ON g.id=d.game WHERE (?='' OR d.theme=?)
              ORDER BY due,box,dropby DESC LIMIT 100""",(theme,theme))]
            scandi=[dict(r) for r in db.execute("""SELECT side,count(*) n,
              SUM((side='w' AND result='1-0') OR (side='b' AND result='0-1')) wins,
              SUM(result='1/2-1/2') draws, SUM(result='*') unfinished,
              SUM(level>0) reviewed,SUM(errors) errors FROM games WHERE eco='B01' GROUP BY side""")]
            return dict(group=group,items=items,scandi=scandi)

    def stats(self):
        with self.db() as db:
            total,done=db.execute('SELECT count(*),count(CASE WHEN level>0 THEN 1 END) FROM games').fetchone()
            daily=db.execute('SELECT count(*) FROM attempts WHERE day=? AND correct=1',(now(),)).fetchone()[0]
            due=db.execute('SELECT count(*) FROM drills WHERE due<=?',(now(),)).fetchone()[0]
            return dict(total=total,done=done,daily=daily,due=due,today=now())

    def answer(self,gid,ply,uci,revealed=False):
        g=self.get(gid)
        before=g['data'][ply-1]
        with self.sf_lock:
            if uci!=before['pv'][0] and not self.practice_sf:
                self.practice_sf=engine()
            result=try_move(self.practice_sf,before,uci)
        if result.get('correct'):
            result['position']=preview(before['fen'],[uci])[0]
        if gid and not revealed and not result.get('illegal'):
            with self.db() as db:
                old=db.execute('SELECT box,due FROM drills WHERE game=? AND ply=?',(gid,ply)).fetchone()
                if old and old['due']<=now():
                    box=min(old['box']+1,5) if result['correct'] else 0
                    due=datetime.date.today()+datetime.timedelta(days=[0,1,3,7,14,30][box])
                    db.execute('UPDATE drills SET due=?,box=? WHERE game=? AND ply=?',(due.isoformat(),box,gid,ply))
                    db.execute("""INSERT INTO attempts VALUES(?,?,?,?) ON CONFLICT(day,game,ply)
                        DO UPDATE SET correct=max(correct,excluded.correct)""",(now(),gid,ply,int(result['correct'])))
                    self.state['version']+=1
        return result

    def stop(self):
        self.closing=True
        self.coach.stop()
        if self.sf:
            self.sf.close()
        if self.practice_sf:
            self.practice_sf.close()
