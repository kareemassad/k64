"""Offline sync tests. All accounts and games are synthetic."""
import io
import json
import tempfile
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError

from library import Archive


def pgn(day, site, moves='1. e4 d5 2. exd5 Qxd5', result='1-0'):
    return (f'[Event "Test"]\n[Site "{site}"]\n[White "Alice"]\n[Black "Bob"]\n'
            f'[Date "2025.01.{day:02}"]\n[Result "{result}"]\n\n{moves} {result}\n\n')


class SyncTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.a = Archive(Path(self.tmp.name))
        self.sync = self.a.sync
        self.sync.fetch = self.fetch
        self.urls = []
        self.new = False
        self.fail = False
        self.names = {'Chess.com':'alice','Lichess':'BOB'}

    def tearDown(self):
        self.a.stop()
        self.tmp.cleanup()

    def fetch(self, url):
        self.urls.append(url)
        if 'lichess.org' in url:
            if self.fail:
                raise HTTPError(url,404,'missing',{},None)
            s = pgn(4,'https://lichess.org/game/AbCdEfGh')
            if self.new:
                s += pgn(5,'https://lichess.org/game/AbCdEfGi')
            s += pgn(6,'test',result='*') + pgn(7,'test',moves='')
            return io.BytesIO(s.encode())
        if url.endswith('archives'):
            data = {'archives':[url[:-8]+'2025/0'+str(i) for i in range(1,4)]}
        else:
            data = {'games':[{'rules':'chess','pgn':pgn(int(url[-1]),'Chess.com')}]}
        return io.BytesIO(json.dumps(data).encode())

    def pull(self,*args,**kwargs):
        self.assertEqual('',self.sync.start(*args,**kwargs))
        deadline = time.monotonic()+10
        while self.a.state['importing'] and time.monotonic()<deadline:
            time.sleep(.01)
        self.assertFalse(self.a.state['importing'])

    def test_full_then_incremental(self):
        self.pull(self.names)
        self.assertEqual(4,self.a.stats()['total'])
        self.assertEqual('b',self.a.library()['games'][0]['side'])
        self.assertEqual(0,self.a.stats()['done'])
        self.urls.clear()
        self.new = True
        self.pull(startup=True)
        self.assertEqual(5,self.a.stats()['total'])
        self.assertFalse(any(u.endswith('2025/01') for u in self.urls))
        self.assertTrue(any('since=' in u for u in self.urls))
        self.assertTrue(any('perfType=correspondence' in u for u in self.urls))
        self.pull(full=True)
        self.assertEqual(5,self.a.stats()['total'])
        self.assertTrue(any(u.endswith('2025/01') for u in self.urls))

    def test_failure_keeps_cursor_and_other_site(self):
        self.fail = True
        self.pull(self.names)
        profiles = self.sync.settings()
        self.assertTrue(profiles['Chess.com']['checked'])
        self.assertFalse(profiles['Lichess']['checked'])
        self.assertIn('Account not found',profiles['Lichess']['status'])
        self.fail = False
        self.pull({'Lichess':'BOB'},False)
        last = self.sync.settings()['Lichess']['checked']
        self.assertTrue(last)
        self.fail = True
        self.pull()
        self.assertEqual(last,self.sync.settings()['Lichess']['checked'])
        self.urls.clear()
        self.pull(startup=True)
        self.assertFalse(self.urls)
        self.pull({})
        self.assertEqual({},self.sync.settings())
        self.assertEqual(4,self.a.stats()['total'])

    def test_matching_paste_and_persistent_account(self):
        self.a.ingest('PGN','','b',pgn(4,'https://lichess.org/AbCdEfGh'),0)
        self.pull({'Lichess':'Bob'})
        self.assertEqual(1,self.a.stats()['total'])
        self.a.stop()
        self.a = Archive(Path(self.tmp.name))
        self.sync = self.a.sync
        self.sync.fetch = self.fetch
        self.assertEqual('Bob',self.sync.settings()['Lichess']['user'])
        self.assertTrue(self.sync.start({'Lichess':'not/a/name'}))
        self.urls.clear()
        self.pull({'Lichess':'alice'})
        self.assertFalse(any('since=' in u for u in self.urls))
        self.assertEqual(1,self.a.stats()['total'])
        self.a.state['importing'] = True
        self.assertIn('already',self.sync.start())
