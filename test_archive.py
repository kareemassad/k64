"""Local correctness checks and optional reproducible Windows benchmark."""
import io, tempfile, time, statistics, sys, unittest
from pathlib import Path
import chess.pgn
from library import Archive, SAMPLE, key

def parse(s):
    return chess.pgn.read_game(io.StringIO(s))

class LibraryTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.a=Archive(Path(self.tmp.name))

    def tearDown(self):
        self.a.stop()
        self.tmp.cleanup()

    def test_aliases_and_dedup(self):
        self.a.ingest('PGN','black,Other','w',SAMPLE+'\n'+SAMPLE,0)
        self.assertEqual(self.a.stats()['total'],1)
        self.assertEqual(self.a.get(1)['side'],'b')
        self.assertEqual(self.a.library('Scandinavian')['total'],1)
        self.assertEqual(self.a.insights()['scandi'][0]['n'],1)
        self.a.ingest('PGN','somebody','b',SAMPLE.replace('White"]','Test"]'),0)
        self.assertEqual(self.a.stats()['total'],1)

    def test_transpositions(self):
        self.a.ingest('PGN','','w','1. Nf3 d5 2. d4 Nf6 *\n\n1. d4 Nf6 2. Nf3 d5 *',0)
        rows=self.a.get(1)['data']
        self.assertEqual(self.a.matches(rows[4]['fen'],1)[0]['game'],2)
        self.assertFalse(self.a.matches(rows[3]['fen'],1))
        matches=self.a.related(1,4)['groups'][0]
        self.assertEqual(matches['kind'],'position')
        self.assertEqual(matches['games'][0]['ply'],4)
        self.assertEqual(matches['n'],1)

    def test_review_context(self):
        self.a.ingest('PGN','','w',SAMPLE,0)
        self.assertEqual(self.a.state['single'],1)
        self.assertEqual(self.a.related(1,15)['groups'],[])
        self.a.ingest('PGN','','b',SAMPLE.replace('White"]','Other"]').replace('exd5 9. Bxa5','Qd8'),0)
        self.assertEqual(self.a.state['single'],2)
        opening=self.a.related(1,0)['groups'][0]
        self.assertEqual((opening['kind'],opening['white'],opening['n']),('opening',0,1))
        exact=self.a.related(1,15)['groups'][0]
        self.assertEqual(exact['games'][0]['reply'],'Qd8')
        self.assertEqual(exact['kind'],'position')
        # Identical theme at two moves in one other game must count as one game.
        with self.a.db() as db:
            db.executemany("INSERT INTO drills(game,ply,theme,dropby) VALUES(2,?,'Loose piece',12)",[(4,),(10,)])
        self.assertEqual(self.a.related(0,16)['groups'][0]['n'],1)
        self.assertEqual(self.a.related(0,16)['groups'][0]['kind'],'theme')
        self.assertEqual(self.a.related(0,16)['groups'][1]['games'][0]['ply'],15)
        self.assertFalse(any(x['kind']=='theme' for x in self.a.related(1,16)['groups']))

    def test_analysis(self):
        self.a.ingest('PGN','','b',SAMPLE,0)
        self.a.enqueue(1)
        deadline=time.monotonic()+15
        while self.a.jobs and time.monotonic()<deadline:
            time.sleep(.03)
        self.assertEqual(self.a.get(1)['level'],1,self.a.state)
        self.assertEqual(self.a.get(1)['data'][16]['grade'],'Blunder')
        self.assertEqual(self.a.stats()['due'],1)
        self.assertFalse(self.a.answer(1,16,'e6d5')['correct'])
        self.assertTrue(self.a.answer(1,16,'a5d8')['correct'])
        self.assertEqual(self.a.stats()['daily'],1)
        self.assertEqual(self.a.stats()['due'],0)

def bench():
    with tempfile.TemporaryDirectory() as d:
        a=Archive(Path(d))
        a.ingest('PGN','','b',SAMPLE,0)
        with a.db() as db:
            db.execute('UPDATE games SET data=? WHERE id=1',(__import__('json').dumps(a.sample['data']),))
            db.executemany("""INSERT INTO games(fingerprint,white,black,played,opening,eco,result,source,side,pgn,data)
              SELECT ?,'Player '||?,black,'2026-12-01',opening,eco,result,source,side,pgn,data FROM games WHERE id=1""",
              ((str(i),i) for i in range(2,10001)))
            db.execute('INSERT INTO positions SELECT p.pos,g.id,p.ply FROM positions p CROSS JOIN games g WHERE p.game=1 AND g.id>1')
        for name,fn in [('first page (50)',a.library),('read review',lambda:a.get(4000)),('search',lambda:a.library('Player 9900')),('stats',a.stats)]:
            samples=[]
            for n in range(60):
                t=time.perf_counter()
                fn()
                samples.append((time.perf_counter()-t)*1000)
            print(name, 'median ms',round(statistics.median(samples),3),'p95 ms',round(sorted(samples)[56],3))
        a.stop()

if __name__ == '__main__':
    if '--bench' in sys.argv:
        bench()
    else:
        unittest.main()
