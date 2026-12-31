"""Serial pulls of public, finished games with independent local checkpoints."""
import io
import json
import re
import threading
import time
from urllib.error import HTTPError

import chess.pgn

SITES = ('Chess.com', 'Lichess')
DAY = 86400000


class GameSync:
    def __init__(self, archive, fetch):
        self.archive = archive
        self.fetch = fetch
        self.retry = {}
        with archive.db() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS accounts(
                site TEXT PRIMARY KEY, user TEXT, auto INTEGER, checked INTEGER DEFAULT 0,
                months TEXT DEFAULT '[]', status TEXT DEFAULT '')""")

    def settings(self):
        with self.archive.db() as db:
            rows = db.execute('SELECT site,user,auto,checked,status FROM accounts').fetchall()
        return {r['site']: dict(r) for r in rows}

    def start(self, names=None, auto=True, full=False, startup=False):
        a = self.archive
        with a.lock:
            if a.state['importing']:
                return 'An import is already running.'
            if names is not None:
                users = {site: names.get(site, '').strip() for site in SITES}
                for site, user in users.items():
                    if user and not re.fullmatch(r'[A-Za-z0-9_-]{1,40}', user):
                        return 'Check your ' + site + ' username.'
                with a.db() as db:
                    for site, user in users.items():
                        if user:
                            db.execute('DELETE FROM accounts WHERE site=? AND lower(user)<>lower(?)', (site,user))
                            db.execute("""INSERT INTO accounts(site,user,auto) VALUES(?,?,?)
                                ON CONFLICT(site) DO UPDATE SET user=excluded.user,auto=excluded.auto""",
                                (site,user,bool(auto)))
                        else:
                            db.execute('DELETE FROM accounts WHERE site=?', (site,))
            profiles = [p for p in self.settings().values() if not startup or p['auto']]
            if not profiles:
                return ''
            a.state.update(importing=True, message='Checking for games…', single=None)
        threading.Thread(target=self.run, args=(profiles, full), daemon=True).start()
        return ''

    def request(self, site, url):
        # Retry once. Keep the cooldown even if the user clicks Fetch again.
        for attempt in range(2):
            while self.retry.get(site, 0) > time.monotonic():
                if self.archive.closing:
                    raise InterruptedError()
                seconds = int(self.retry[site] - time.monotonic()) + 1
                self.archive.state['message'] = f'{site} rate limit · retry in {seconds}s'
                time.sleep(1)
            try:
                return self.fetch(url)
            except HTTPError as exc:
                exc.close()
                if exc.code != 429:
                    raise
                delay = (exc.headers or {}).get('Retry-After', '')
                self.retry[site] = time.monotonic() + max(60, int(delay) if delay.isdigit() else 60)
                if attempt or self.retry[site] - time.monotonic() > 180:
                    raise

    def streams(self, profile, since, months):
        site, user = profile['site'], profile['user']
        if site == 'Lichess':
            url = f'https://lichess.org/api/games/user/{user}?clocks=true&opening=true&evals=false'
            # Exports are ordered by start time. A correspondence game can finish months later.
            queries = [''] if not since else [
                f'&since={max(0, since - 2*DAY)}',
                f'&until={max(0, since - 2*DAY - 1)}&perfType=correspondence']
            for query in queries:
                with self.request(site, url + query) as response:
                    with io.TextIOWrapper(response, encoding='utf-8-sig') as stream:
                        yield stream
            return
        base = 'https://api.chess.com/pub/player/' + user.lower() + '/games/'
        with self.request(site, base + 'archives') as response:
            urls = sorted(set(json.load(response)['archives']))
        for url in reversed(urls):
            if not re.fullmatch(re.escape(base) + r'\d{4}/\d{2}', url, re.I):
                raise ValueError('Invalid archive link')
            month = url[-7:]
            if since and month in months and url not in urls[-2:]:
                continue
            time.sleep(.5)
            with self.request(site, url) as response:
                games = json.load(response)['games']
            with io.StringIO('\n\n'.join(g['pgn'] for g in games
                              if g.get('rules') in ('chess','oddschess') and g.get('pgn'))) as stream:
                yield stream
            months.add(month)

    def run(self, profiles, full):
        a = self.archive
        summaries = []
        try:
            for profile in profiles:
                site = profile['site']
                count = seen = 0
                started = int(time.time()*1000)
                a.state['message'] = f'Checking {site}…'
                try:
                    with a.db() as db:
                        previous = db.execute('SELECT months FROM accounts WHERE site=?', (site,)).fetchone()
                    months = set() if full else set(json.loads(previous[0]))
                    since = 0 if full else profile['checked']
                    for stream in self.streams(profile, since, months):
                        while not a.closing:
                            batch = []
                            for _ in range(32):
                                game = chess.pgn.read_game(stream)
                                if game is None:
                                    break
                                if not game.errors and game.headers.get('Result') in ('1-0','0-1','1/2-1/2'):
                                    batch.append(game)
                            if batch:
                                with a.db() as db:
                                    added = sum(bool(a.store(db,g,site,profile['user'],'w')) for g in batch)
                                count += added
                                seen += len(batch)
                                a.state['message'] = f'{site} · {seen:,} checked · {count:,} new'
                                if added:
                                    a.state['version'] += 1
                            if game is None:
                                break
                        if a.closing:
                            return
                    status = f'{count:,} new' if count else 'Up to date'
                    with a.db() as db:
                        db.execute('UPDATE accounts SET checked=?,months=?,status=? WHERE site=? AND user=?',
                                   (started,json.dumps(sorted(months)),status,site,profile['user']))
                except Exception as exc:
                    if a.closing:
                        return
                    code = getattr(exc,'code',None)
                    reason = {404:'Account not found',429:'Rate limited'}.get(code,'Sync interrupted')
                    status = f'{count:,} new · {reason}. Try again.'
                    with a.db() as db:
                        db.execute('UPDATE accounts SET status=? WHERE site=? AND user=?',
                                   (status,site,profile['user']))
                summaries.append(f'{site} · {status}')
        finally:
            a.state.update(message='    '.join(summaries), importing=False, version=a.state['version']+1)
