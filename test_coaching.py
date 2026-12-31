import json
import random
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import chess
from analysis import ASSETS, preview
from coaching import observations, history, classify, effect, pawn_features, file_type
from library import Archive


class CoachTests(unittest.TestCase):
    def setUp(self):
        self.rows=json.loads((ASSETS/'sample.json').read_text())

    def test_actual_discovery(self):
        for ply in (13,14):
            facts=observations(history(self.rows,ply))
            rays=[f['arrow'] for f in facts if f['title']=='A hidden line to the queen']
            self.assertEqual(rays,[['d2','a5']])
        b=history(self.rows,15)
        self.assertEqual(observations(b)[0]['title'],'Discovered attack')
        self.assertIn('can take the queen on a5',effect(b,b.parse_san('exd5')))
        self.assertIn('escapes',effect(b,b.parse_san('Qd8')))
        b.push_san('Qd8')
        self.assertFalse(any(f['title'] in ('Discovered attack','The queen’s retreat') for f in observations(b)))

    def test_reject_stale_position(self):
        self.rows[12]['fen']=self.rows[9]['fen']
        with self.assertRaises(ValueError):
            history(self.rows,12)

    def test_pawn_structure(self):
        b=chess.Board('4k3/8/2p5/8/3P3P/8/8/R3K3 w - - 0 1')
        features=set(pawn_features(b,chess.WHITE))
        self.assertIn(('passed',chess.H4),features)
        self.assertNotIn(('passed',chess.D4),features)
        self.assertIn(('isolated',chess.D4),features)
        self.assertEqual(file_type(b,0,True),'open')
        self.assertEqual(file_type(b,2,True),'half-open')
        self.assertIsNone(file_type(b,3,True))
        self.assertTrue(any(f['arrow']==['d4','d5'] for f in observations(b)))

    def test_terminal_and_pin(self):
        b=chess.Board()
        for san in ['f3','e5','g4','Qh4#']:
            b.push_san(san)
        self.assertEqual(observations(b)[0]['title'],'Checkmate')
        b=chess.Board('4r1k1/8/8/8/8/8/4N3/4K3 w - - 0 1')
        self.assertEqual(observations(b)[0]['title'],'Pinned to the king')

    def test_scoring(self):
        def results(a,b,white=True):
            return classify([dict(cp=x[1],first=x[0],mate=None,firstMate=None) for x in (a,b)],white)
        self.assertEqual(results((100,90), (10,20)),'Consistent preference')
        self.assertEqual(results((100,90), (10,20),False),'Consistent preference')
        self.assertEqual(results((50,50),(49,55)),'Close choices')
        self.assertEqual(results((10,50),(30,10)),'Unsettled')
        self.assertEqual(results((90,4),(55,60)),'Unsettled')

    def test_comparison_cache(self):
        with tempfile.TemporaryDirectory() as d:
            a=Archive(Path(d))
            try:
                obj=a.coach.inspect(0,15,True,'a5d5')
                self.assertEqual(obj['lines'][0]['san'],'Qd8')
                self.assertIn('exd5',[x['san'] for x in obj['lines']])
                for line in obj['lines']:
                    self.assertEqual(preview(self.rows[15]['fen'],line['pv'])[0]['san'],line['san'])
                with patch('coaching.compare',side_effect=AssertionError('cache miss')):
                    self.assertEqual(a.coach.inspect(0,15,True,'a5d5')['lines'],obj['lines'])
                self.assertEqual(a.stats()['daily'],0)
            finally:
                a.stop()

    def test_generated_positions(self):
        randomizer=random.Random(101)
        for _ in range(25):
            b=chess.Board()
            for i in range(100):
                if b.is_game_over():
                    break
                state=b.fen()
                for f in observations(b):
                    if f['title'] in ['Pawn tension','A possible pawn break']:
                        m=chess.Move.from_uci(''.join(f['arrow']))
                        self.assertIn(m,b.legal_moves)
                    for s in f['squares']:
                        self.assertIn(s,chess.SQUARE_NAMES)
                m=randomizer.choice(list(b.legal_moves))
                effect(b,m)
                self.assertEqual(b.fen(),state)
                b.push(m)


if __name__=='__main__':
    unittest.main()
