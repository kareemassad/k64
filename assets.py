"""One-time offline asset preparation for the Windows build."""
import concurrent.futures, csv, hashlib, io, json, pathlib, sys, urllib.request, zipfile
import chess

root = pathlib.Path(__file__).parent
out = root / "assets"
out.mkdir(exist_ok=True)
cache = root / ".build"
cache.mkdir(exist_ok=True)

def download(url):
    with urllib.request.urlopen(url, timeout=90) as f:
        return f.read()

def piece(name):
    data = download(f"https://raw.githubusercontent.com/lichess-org/lila/master/public/piece/cburnett/{name}.svg")
    assert data.startswith(b"<svg")
    (out / (name + ".svg")).write_bytes(data)

def book(letter):
    data = download(f"https://raw.githubusercontent.com/lichess-org/chess-openings/master/{letter}.tsv")
    result = {}
    for row in csv.DictReader(io.StringIO(data.decode()), delimiter="\t"):
        b = chess.Board()
        for token in row["pgn"].split():
            if not token.endswith("."):
                b.push_san(token)
        result[b.epd()] = [row["eco"], row["name"]]
    return result

if __name__ == "__main__":
    if not (out / "stockfish.exe").exists():
        archive = cache / "stockfish.zip"
        if not archive.exists():
            archive.write_bytes(download("https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-windows-x86-64-universal.zip"))
        if hashlib.sha256(archive.read_bytes()).hexdigest() != "3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7":
            raise ValueError("Stockfish archive checksum mismatch. Remove .build/stockfish.zip and retry.")
        with zipfile.ZipFile(archive) as z:
            (out / "stockfish.exe").write_bytes(z.read("stockfish/stockfish-windows-x86-64-universal.exe"))
            (out / "Stockfish-AUTHORS.txt").write_bytes(z.read("stockfish/AUTHORS"))
    if '--refresh' not in sys.argv and (out/'book.json').exists() and len(list(out.glob('??.svg'))) == 12:
        sys.exit(0)
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        list(pool.map(piece, [c+p for c in "wb" for p in "KQRBNP"]))
        openings = {}
        for subset in pool.map(book, "abcde"):
            openings.update(subset)
        (out / "book.json").write_text(json.dumps(openings), encoding="utf-8")
        print(len(openings), "opening positions")
