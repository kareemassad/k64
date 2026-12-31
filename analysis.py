"""Local position evaluation and conservative, board-derived review labels."""
import json
import math
import os
from pathlib import Path
import subprocess
import chess
import chess.engine

ASSETS = Path(__file__).parent / 'assets'
BOOK = json.loads((ASSETS / 'book.json').read_text())
SAMPLE = """[Event "k64 lesson"]
[White "White"]
[Black "Black"]
[Result "*"]

1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 4. d4 Nf6 5. Nf3 c6 6. Bc4 Bf5 7. Bd2 e6 8. Nd5 exd5 9. Bxa5 *
"""

def engine():
    sf = chess.engine.SimpleEngine.popen_uci(str(ASSETS / 'stockfish.exe'),
        creationflags=subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS)
    sf.configure({'Threads': min(3, max(1, (os.cpu_count() or 4)//3)), 'Hash': 128})
    return sf

def parse(game):
    b = game.board()
    positions = [{'fen': b.fen(), 'san':'', 'uci':'', 'ply':0}]
    eco, opening = '', 'Unclassified opening'
    for i, node in enumerate(game.mainline(), 1):
        m = node.move
        row = {'san':b.san(m), 'uci':m.uci(), 'ply':i, 'white':b.turn, 'number':b.fullmove_number,
               'clock':node.clock()}
        b.push(m)
        if i <= 40 and b.epd() in BOOK:
            eco, opening = BOOK[b.epd()]
        positions.append(dict(row, fen=b.fen()))
    return positions, eco, opening

def evaluate(sf, b, nodes):
    outcome = b.outcome()
    if outcome:
        return dict(cp=0 if outcome.winner is None else (100000 if outcome.winner else -100000),
                    line='', pv=[], depth=0, mate=0 if b.is_checkmate() else None)
    info = sf.analyse(b, chess.engine.Limit(nodes=nodes))
    score = info['score'].white()
    pv = info.get('pv', [])[:6]
    return dict(cp=score.score(mate_score=100000), mate=score.mate(), depth=info['depth'],
                line=b.variation_san(pv), pv=[m.uci() for m in pv])

def chance(cp):
    return 100 / (1 + math.exp(-max(-20, min(20, cp/280))))

def loss(before, after, white):
    return max(0, (chance(before['cp'])-chance(after['cp'])) * (1 if white else -1))

def detail(prev, cur):
    b = chess.Board(cur['fen'])
    if b.is_checkmate():
        return 'Checkmate', 'The king is in check and has no legal escape.'
    if not cur['pv']:
        return 'Game over', 'The position is drawn.'
    reply = chess.Move.from_uci(cur['pv'][0])
    name = b.san(reply)
    piece = b.piece_at(reply.to_square)
    attacker = chess.piece_name(b.piece_type_at(reply.from_square))
    if cur['mate'] and cur['mate'] * (1 if b.turn else -1) > 0:
        return 'Mate allowed', f'{name} starts a forced mate. Check the forcing replies before committing.'
    if prev['mate'] and prev['mate'] * (1 if cur['white'] else -1) > 0 and not cur['mate']:
        return 'Missed mate', 'There was a forced mate here. Start with checks and compare the escape squares.'
    if piece and b.is_capture(reply) and not b.is_attacked_by(not b.turn, reply.to_square):
        square = chess.square_name(reply.to_square)
        return 'Loose piece', f'{name} captures your {chess.piece_name(piece.piece_type)} on {square}. No piece currently guards that square.'
    b.push(reply)
    targets = [s for s in b.attacks(reply.to_square) if b.color_at(s)==b.turn and b.piece_type_at(s) in (4,5,6)]
    if len(targets) >= 2:
        return 'Fork', f'{name} lets the {attacker} attack ' + ' and '.join(chess.square_name(s) for s in targets[:2]) + '.'
    if piece:
        return 'Capture allowed', f'Check the exchange after {name}. Your opponent can immediately take the {chess.piece_name(piece.piece_type)}.'
    if b.is_check():
        return 'Forcing check', f'{name} gives check. Look at your legal replies before choosing this line.'
    phase = 'Endgame' if len(b.piece_map())<=12 else ('Opening' if cur['number']<=12 else 'Middlegame')
    return phase+' decision', f'Compare the position after {name} with the alternative below. The engine found no simple explanation for the difference.'

def review(sf, rows, deep, progress):
    b = chess.Board(rows[0]['fen'])
    nodes, verify = (140000, 550000) if deep else (14000, 105000)
    verified = set()
    for i, r in enumerate(rows):
        if i:
            b.push_uci(r['uci'])
        r.pop('theme',None)
        r.pop('note',None)
        r.update(evaluate(sf,b,nodes))
        progress(i,len(rows))
    # Recheck both sides of each large swing. Reuse overlapping work.
    for i in range(1,len(rows)):
        if loss(rows[i-1], rows[i],rows[i]['white']) < 5:
            continue
        for j in (i-1,i):
            if j not in verified:
                progress(j,len(rows),True)
                board = chess.Board(rows[0]['fen'])
                for x in rows[1:j+1]:
                    board.push_uci(x['uci'])
                rows[j].update(evaluate(sf, board, verify))
                verified.add(j)
    for i, r in enumerate(rows[1:],1):
        p = rows[i-1]
        best = p['pv'] and p['pv'][0] == r['uci']
        drop = 0 if best else loss(p,r,r['white'])
        grade = 'Best' if best else 'Good' if drop < 5 else 'Inaccuracy' if drop < 10 else 'Mistake' if drop < 20 else 'Blunder'
        r.update(grade=grade, drop=round(drop,2), checked=(i-1 in verified and i in verified))
        if drop >= 5:
            r['theme'], r['note'] = detail(p,r)
    return rows

def try_move(sf, before, uci):
    b = chess.Board(before['fen'])
    m = chess.Move.from_uci(uci)
    if m not in b.legal_moves:
        return {'illegal':True}
    best = before['pv'][0]
    if uci == best:
        return {'correct':True, 'san':b.san(m)}
    # Re-evaluate the stored answer and the played alternative with the same budget.
    def after(move):
        b.push_uci(move)
        result = evaluate(sf,b,160000)
        b.pop()
        return result
    ideal, actual = after(best), after(uci)
    return {'correct':loss(ideal, actual, b.turn) <= 2.0, 'san':b.san(m), 'reply':actual['line']}

def preview(fen, pv):
    b = chess.Board(fen)
    out = []
    for u in pv:
        m = b.parse_uci(u)
        san = b.san(m)
        b.push(m)
        out.append(dict(fen=b.fen(),uci=u,san=san))
    return out
