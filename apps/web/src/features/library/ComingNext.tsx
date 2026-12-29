import type { CatalogGame } from '@rogue-archive/catalog';
import { href } from '../../app/router.ts';
import { leadAuthor } from '../../lib/authors.ts';
import type { LibrarySections } from './filter.ts';

/** Roadmap entries shown before "the full roadmap". */
const NEXT_UP = 3;

const WATCHLIST_NOTE = 'Games we would like to include once their redistribution rights are resolved.';

function RoadmapList({ games }: { games: CatalogGame[] }) {
  return (
    <ol className="roadmap">
      {games.map((game) => (
        <li key={game.id} className="roadmap__item">
          <a href={href(`/games/${game.id}`)} className="roadmap__link">
            <span className="roadmap__glyph" aria-hidden="true">
              {game.glyph}
            </span>
            <span className="roadmap__text">
              <span className="roadmap__title">{game.title}</span>
              <span className="roadmap__rationale">{game.description}</span>
            </span>
            <span className="roadmap__meta">
              {game.firstReleased ? <span>{game.firstReleased}</span> : null}
              <span className="roadmap__author">{leadAuthor(game.authors)}</span>
            </span>
          </a>
        </li>
      ))}
    </ol>
  );
}

function Watchlist({ games }: { games: CatalogGame[] }) {
  return (
    <ul className="watchlist">
      {games.map((game) => (
        <li key={game.id}>
          <a href={href(`/games/${game.id}`)}>
            <strong>{game.title}</strong>
          </a>
          <span> — {game.blockers[0]}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The games that cannot be played yet: the next few of the roadmap, with the
 * rest and the watchlist folded away. With nothing on the roadmap the
 * watchlist stands for itself.
 */
export function ComingNext({
  roadmap,
  watchlist,
  filtered,
}: Pick<LibrarySections, 'roadmap' | 'watchlist'> & { filtered: boolean }) {
  if (roadmap.length === 0) {
    if (watchlist.length === 0) return null;
    return (
      <section className="library-section" aria-labelledby="watchlist-title">
        <div className="section-heading">
          <h2 id="watchlist-title" className="section-title">
            Watchlist
          </h2>
          <p className="section-note">{WATCHLIST_NOTE}</p>
        </div>
        <Watchlist games={watchlist} />
      </section>
    );
  }
  const nextUp = filtered ? roadmap : roadmap.slice(0, NEXT_UP);
  const later = filtered ? [] : roadmap.slice(NEXT_UP);
  return (
    <section className="library-section" aria-labelledby="roadmap-title">
      <div className="section-heading">
        <h2 id="roadmap-title" className="section-title">
          Coming next
        </h2>
        <p className="section-note">
          Not playable yet. A game is added only when it runs completely and its licensing is clear.
        </p>
      </div>
      <RoadmapList games={nextUp} />
      {later.length > 0 || watchlist.length > 0 ? (
        <details className="roadmap-more" open={filtered}>
          <summary>
            {later.length > 0
              ? `The full roadmap (${later.length} more)${watchlist.length > 0 ? ' and the watchlist' : ''}`
              : 'The watchlist'}
          </summary>
          {later.length > 0 ? <RoadmapList games={later} /> : null}
          {watchlist.length > 0 ? (
            <>
              <h3 className="subsection-title">Watchlist</h3>
              <p className="section-note">{WATCHLIST_NOTE}</p>
              <Watchlist games={watchlist} />
            </>
          ) : null}
        </details>
      ) : null}
    </section>
  );
}
