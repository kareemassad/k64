"""Position facts are computed from the board. Search estimates are exposed separately."""
import hashlib
import json
import threading
import chess
import chess.engine
from analysis import engine, evaluate, preview

sq = chess.square_name
name = chess.piece_name
side = chess.COLOR_NAMES
CENTRE = {chess.D4, chess.E4, chess.D5, chess.E5}
START = chess.Board()
BUDGETS = (60_000, 320_000)
VERSION = 'sf19-coach-2'

# Principles are prompts for calculation, separate from board and engine evidence.
PRINCIPLES = {
    'Discovered attack': 'When a piece moves, check the line it just opened before deciding whether to take it.',
    'Queen under attack': 'Compare moving the queen with blocking the attack or taking the attacker.',
    'Pinned to the king': 'A pinned piece can sometimes move along the pin or take the pinning piece. Check the line to its king.',
    'A hidden line to the queen': 'Look for a move that clears the line and creates a second threat. Your opponent may only have time to deal with one.',
    'A possible pawn break': 'Calculate the exchanges first. The point of a break is often to free a piece behind the pawns.',
    'Pawn tension': 'Before releasing tension, identify which side gets an improved piece from the recapture.',
    'Rook activity': 'Look for an entry square. A file matters most when the rook can use it to attack a target.',
    'Passed pawn': 'Count the moves to promotion and check whether a king or piece can stop the pawn before you push.',
    'Isolated pawn': 'A neighboring pawn cannot protect it. Compare blockading it with the activity its advance might create.',
    'Development': 'Look for a developing move that also attacks a target or protects a central pawn.',
}


def fact(title, text, question, squares=(), arrow=None):
    return dict(title=title, text=text, question=question,
                squares=[sq(s) for s in squares], arrow=[sq(s) for s in arrow] if arrow else [],
                principle=PRINCIPLES.get(title,''))


def history(rows, ply):
    if not 0 <= ply < len(rows):
        raise ValueError('Position outside the game')
    b = chess.Board(rows[0]['fen'])
    for row in rows[1:ply+1]:
        b.push_uci(row['uci'])
    if b.fen() != rows[ply]['fen'] or not b.is_valid():
        raise ValueError('Saved board does not match the game.')
    return b


def free_to_capture(b, origin, target):
    # Whether a capture is possible if that color were on move. Excludes absolute pins.
    test = b.copy(stack=False)
    test.turn = b.color_at(origin)
    return any(m.from_square == origin and m.to_square == target for m in
               test.generate_legal_moves(chess.BB_SQUARES[origin], chess.BB_SQUARES[target]))


def pawn_features(b, c):
    own, other = b.pieces(chess.PAWN,c), b.pieces(chess.PAWN,not c)
    for p in own:
        f, r = chess.square_file(p), chess.square_rank(p)
        ahead = lambda x: (chess.square_rank(x)-r)*(1 if c else -1) > 0
        adjacent = lambda x: abs(chess.square_file(x)-f) <= 1
        if not any(adjacent(x) and ahead(x) for x in other) and not any(
                chess.square_file(x)==f and ahead(x) for x in own):
            yield 'passed', p
        if not any(abs(chess.square_file(x)-f)==1 for x in own):
            yield 'isolated', p


def file_type(b, f, c):
    mask = chess.BB_FILES[f]
    if b.pawns & b.occupied_co[c] & mask:
        return None
    return 'half-open' if b.pawns & mask else 'open'


def observations(b):
    """Present current geometry and questions. Never infer intent from an evaluation."""
    color = b.turn
    me, them = side[color].title(), side[not color].title()
    if b.is_game_over():
        return [fact('Checkmate' if b.is_checkmate() else 'Draw', 'The game is over on this board.', '')]
    out = []
    if b.is_check():
        out.append(fact('King in check', f'{me} must answer the check.',
                        'Can you capture the attacker, block the check or move the king?',
                        [b.king(color), *b.checkers()]))
    for q in b.pieces(chess.QUEEN, color):
        for origin in b.attackers(not color, q):
            if not free_to_capture(b,origin,q):
                continue
            attacker = name(b.piece_type_at(origin))
            text = f'The {attacker} on {sq(origin)} attacks the queen on {sq(q)}.'
            title = 'Queen under attack'
            if b.move_stack:
                prev = b.copy()
                move = prev.pop()
                if (prev.piece_at(origin)==b.piece_at(origin) and prev.piece_at(q)==b.piece_at(q)
                    and origin not in prev.attackers(not color,q)):
                    if chess.between(origin,q) & chess.BB_SQUARES[move.from_square]:
                        title = 'Discovered attack'
                        text = f'{prev.san(move)} clears {sq(move.from_square)}. '+text
            out.append(fact(title,text,'Can you save the queen while keeping your other pieces coordinated?',
                            [origin,q], [origin,q]))
    for c in (color,not color):
        who=side[c].title()
        for p in chess.SquareSet(b.occupied_co[c]):
            if b.is_pinned(c,p):
                out.append(fact('Pinned to the king',
                    f'{who}’s {name(b.piece_type_at(p))} on {sq(p)} is pinned to the king on {sq(b.king(c))}.',
                    'Which moves keep the line blocked?', [p,b.king(c)]))
                break
    # Detect a latent line, including Bd2 / Nc3 / Qa5 in the Scandinavian, from geometry alone.
    for c in (color,not color):
        for q in b.pieces(chess.QUEEN,not c):
            for a in b.pieces(chess.BISHOP,c) | b.pieces(chess.ROOK,c):
                between = chess.between(a,q)
                blockers = chess.SquareSet(between & b.occupied)
                if len(blockers)!=1 or not blockers & b.occupied_co[c]:
                    continue
                x = next(iter(blockers))
                if not (b.attackers_mask(c,q,b.occupied ^ chess.BB_SQUARES[x]) & chess.BB_SQUARES[a]):
                    continue
                test=b.copy(stack=False)
                if test.turn!=c:
                    test.ep_square=None
                test.turn=c
                if not any(m.to_square!=q and not chess.BB_SQUARES[m.to_square] & between
                           for m in test.generate_legal_moves(chess.BB_SQUARES[x])):
                    continue
                out.append(fact('A hidden line to the queen',
                    f'Only the {name(b.piece_type_at(x))} on {sq(x)} stands between the {name(b.piece_type_at(a))} on {sq(a)} and the queen on {sq(q)}.',
                    'What changes if that piece moves off the line?', [a,x,q],[a,q]))
    if (b.piece_at(chess.A5)==chess.Piece(chess.QUEEN,chess.BLACK) and
            b.piece_at(chess.C6)==chess.Piece(chess.PAWN,chess.BLACK) and
            not b.piece_at(chess.B6) and not b.piece_at(chess.C7)):
        out.append(fact('The queen’s retreat',
            'The c6 pawn covers b5 and d5. The diagonal from a5 through b6 to c7 is clear.',
            'Can White develop with tempo? Before retreating to c7, check which white pieces can reach it.',
            [chess.A5,chess.C6,chess.B5,chess.D5,chess.C7],[chess.A5,chess.C7]))
    for m in b.generate_legal_moves(b.pawns & b.occupied_co[color]):
        if b.is_capture(m) or m.promotion or chess.square_file(m.to_square) not in range(2,6):
            continue
        targets=chess.SquareSet(chess.BB_PAWN_ATTACKS[color][m.to_square]) & b.pieces(chess.PAWN,not color)
        if targets:
            target=next(iter(targets))
            out.append(fact('A possible pawn break',
                f'{b.san(m)} would put pressure on the {sq(target)} pawn.',
                'After a trade, which piece can use the file? Check the move before committing.',
                [m.from_square,m.to_square,target],[m.from_square,m.to_square]))
    for c in (color,not color):
        who=side[c].title()
        for r in b.pieces(chess.ROOK,c):
            f=chess.square_file(r)
            kind=file_type(b,f,c)
            if kind:
                out.append(fact('Rook activity',f'{who}’s rook on {sq(r)} sits on a {kind} {sq(r)[0]}-file.',
                    'Where can the rook enter, and what blocks its path?', [r]))
                break
        seen=set()
        for kind,p in pawn_features(b,c):
            if kind in seen:
                continue
            seen.add(kind)
            if kind=='passed':
                out.append(fact('Passed pawn',f'{who}’s pawn on {sq(p)} has no enemy pawn ahead on its file or either neighboring file.',
                    'Which piece can blockade it, and which can support it?', [p]))
            else:
                out.append(fact('Isolated pawn',f'{who} has no pawn on either file next to the {sq(p)} pawn.',
                    'Can it advance with support, or will a piece have to defend it?', [p]))
    for p in b.pieces(chess.PAWN,color):
        for target in b.attacks(p) & b.pieces(chess.PAWN,not color):
            if free_to_capture(b,p,target):
                out.append(fact('Pawn tension',f'The {sq(p)} pawn can capture on {sq(target)}.',
                    'Compare exchanging now with keeping the tension. Which file opens?', [p,target],[p,target]))
                break
    if b.fullmove_number <= 15:
        for c in (color,not color):
            home=[s for s in (START.pieces(chess.BISHOP,c)|START.pieces(chess.KNIGHT,c))
                  if b.piece_at(s)==START.piece_at(s)]
            if home:
                out.append(fact('Development',f'{side[c].title()} has minor pieces on their starting squares at '+', '.join(map(sq,home))+'.',
                    'Which piece can develop while also influencing the center?',home))
    return out or [fact('Compare the plans',f'{me} to move against {them}.',
                'Which candidate improves a piece and limits the reply? Test it on the board.')]


def effect(b, m):
    """One observable change, with no claim that it caused the evaluation gap."""
    c = b.turn
    piece = b.piece_type_at(m.from_square)
    f, t = m.from_square,m.to_square
    a = b.copy()
    a.push(m)
    if a.is_checkmate():
        return 'This is checkmate.'
    if a.is_game_over():
        return 'This ends the game in a draw.'
    if b.is_castling(m):
        return f'Castling places the king on {sq(a.king(c))} and brings the rook toward the center.'
    if m.promotion:
        return f'The pawn promotes to a {name(m.promotion)} on {sq(t)}.'
    for q in b.pieces(chess.QUEEN,c):
        if any(free_to_capture(b,x,q) for x in b.attackers(not c,q)):
            dest=t if q==f else q
            attacks=[x for x in a.attackers(not c,dest) if free_to_capture(a,x,dest)]
            if attacks:
                origin=attacks[0]
                return f'The {name(a.piece_type_at(origin))} on {sq(origin)} can take the queen on {sq(dest)}.'
            return f'The queen escapes the immediate attack on {sq(q)}.' if dest!=q else f'The queen on {sq(q)} can no longer be taken immediately.'
    if b.is_capture(m):
        victim=chess.PAWN if b.is_en_passant(m) else b.piece_type_at(t)
        return f'The {name(piece)} takes a {name(victim)} on {sq(t)}.' if not b.is_en_passant(m) else 'This captures the pawn en passant.'
    for q in a.pieces(chess.QUEEN,not c):
        for x in a.attackers(c,q):
            if x not in b.attackers(c,q) and free_to_capture(a,x,q):
                return f'The {name(a.piece_type_at(x))} on {sq(x)} now attacks the queen on {sq(q)}.'
    if a.is_check():
        return 'This gives check and requires an immediate reply.'
    if piece==chess.ROOK and (kind:=file_type(a,chess.square_file(t),c)):
        return f'The rook occupies the {kind} {sq(t)[0]}-file.'
    if piece==chess.PAWN:
        targets=a.attacks(t) & a.pieces(chess.PAWN,not c)
        if targets:
            return f'The {sq(t)} pawn now attacks the pawn on {sq(next(iter(targets)))}.'
        if ('passed',t) in set(pawn_features(a,c)):
            return f'The passed pawn is now on {sq(t)}.'
    central=sorted((set(a.attacks(t))-set(b.attacks(f))) & CENTRE)
    dev=piece in (chess.KNIGHT,chess.BISHOP) and START.piece_at(f)==b.piece_at(f)
    if central:
        return f'The {name(piece)} on {sq(t)} now covers '+ ' and '.join(map(sq,central))+'.'
    if dev:
        return f'The {name(piece)} leaves its starting square on {sq(f)} for {sq(t)}.'
    for x in a.pieces(chess.BISHOP,c)|a.pieces(chess.ROOK,c):
        if x!=t and len(a.attacks(x))>len(b.attacks(x)) and f in b.attacks(x):
            return f'Leaving {sq(f)} opens more squares for the {name(a.piece_type_at(x))} on {sq(x)}.'
    return ''


def classify(lines, white):
    """A conservative label for a bounded comparison, never a proof of a plan."""
    sign = 1 if white else -1
    lines.sort(key=lambda x: -sign*x['cp'])
    if len(lines)==1:
        return 'Only legal move'
    if any(l['mate'] is not None or l['firstMate'] is not None for l in lines):
        return 'Mate line found'
    if any(abs(l['cp']-l['first'])>45 for l in lines):
        return 'Unsettled'
    if (lines[0]['cp']-lines[1]['cp'])*sign<35:
        return 'Close choices'
    if any((lines[0]['first']-l['first'])*sign<35 for l in lines[1:]):
        return 'Unsettled'
    return 'Consistent preference'


def compare(sf, b, played, candidate=''):
    if b.is_game_over():
        return dict(lines=[],verdict='Game over')
    # MultiPV only proposes candidates. Each continuation gets two fresh single-line searches.
    sf.configure({'Clear Hash':None})
    info=sf.analyse(b,chess.engine.Limit(nodes=130000),multipv=2)
    choices=[i['pv'][0] for i in info if i.get('pv')]
    if not choices:
        raise ValueError('No engine line available.')
    choices.extend(b.parse_uci(u) for u in (played,candidate) if u)
    lines=[]
    for move in dict.fromkeys(choices):
        if move not in b.legal_moves:
            raise ValueError('Illegal candidate.')
        after=b.copy()
        after.push(move)
        checks=[]
        for nodes in BUDGETS:
            sf.configure({'Clear Hash':None})
            checks.append(evaluate(sf,after,nodes))
        first,final=checks
        pv=[move.uci(),*final['pv']]
        # Re-parse the entire PV to reject malformed or stale replies before display.
        preview(b.fen(),pv)
        lines.append(dict(san=b.san(move),uci=move.uci(),effect=effect(b,move),
                    first=first['cp'],firstMate=first['mate'],cp=final['cp'],mate=final['mate'],
                    depths=[first['depth'],final['depth']],pv=pv,
                    line=b.variation_san([chess.Move.from_uci(u) for u in pv])))
    return dict(lines=lines,verdict=classify(lines,b.turn),budgets=BUDGETS)


class Coach:
    def __init__(self,archive):
        self.archive=archive
        self.lock=threading.Lock()
        self.sf=None
        with archive.db() as db:
            db.execute('CREATE TABLE IF NOT EXISTS coaching(cache_key TEXT PRIMARY KEY, data TEXT NOT NULL)')

    def inspect(self,gid,ply,search=False,candidate=''):
        rows=self.archive.get(gid)['data']
        b=history(rows,ply)
        actual=rows[ply+1]['uci'] if ply+1<len(rows) else ''
        if not search:
            return dict(facts=observations(b),white=b.turn,terminal=b.is_game_over())
        key=hashlib.sha256(json.dumps([VERSION,rows[0]['fen'],[m.uci() for m in b.move_stack],actual,candidate]).encode()).hexdigest()
        with self.lock:
            with self.archive.db() as db:
                saved=db.execute('SELECT data FROM coaching WHERE cache_key=?',(key,)).fetchone()
            if saved:
                return json.loads(saved[0])
            if self.archive.closing:
                raise InterruptedError()
            if not self.sf:
                self.sf=engine()
                self.sf.configure({'Threads':1})
            try:
                data=compare(self.sf,b,actual,candidate)
            except chess.engine.EngineError:
                self.sf.close()
                self.sf=None
                raise
            with self.archive.db() as db:
                db.execute('INSERT OR REPLACE INTO coaching VALUES (?,?)',(key,json.dumps(data)))
            return data

    def stop(self):
        if self.sf:
            self.sf.close()
