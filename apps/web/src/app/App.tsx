import { isLaunchable } from '@rogue-archive/catalog';
import { useEffect, useRef } from 'react';
import { SiteFooter } from '../components/SiteFooter.tsx';
import { SiteHeader } from '../components/SiteHeader.tsx';
import { InstallNotice } from '../features/install/InstallNotice.tsx';
import { AboutPage } from '../routes/AboutPage.tsx';
import { GameDetailPage } from '../routes/GameDetailPage.tsx';
import { LibraryPage } from '../routes/LibraryPage.tsx';
import { NotFoundPage } from '../routes/NotFoundPage.tsx';
import { PlayPage } from '../routes/PlayPage.tsx';
import { SettingsPage } from '../routes/SettingsPage.tsx';
import { hasAdapter } from './adapters.ts';
import { gamesById } from './catalog.ts';
import { useRoute, type Route } from './router.ts';
import { useSettings } from './settings.tsx';
import { applyThemeColor } from './theme-color.ts';

/**
 * What an address leads to: unknown games are pages that do not exist, and
 * so is playing a game there is no port of. (One that is ported but not
 * listed as playable yet opens by its address, for trying it out.)
 */
function resolve(route: Route): Route {
  if (route.name !== 'game' && route.name !== 'play') return route;
  const game = gamesById.get(route.id);
  if (!game || (route.name === 'play' && !isLaunchable(game) && !hasAdapter(game.adapter)))
    return { name: 'not-found', path: `/${route.name}/${route.id}` };
  return route;
}

function titleFor(route: Route): string {
  switch (route.name) {
    case 'game':
    case 'play':
      return `${gamesById.get(route.id)!.title} · Rogue Archive`;
    case 'settings':
      return 'Settings · Rogue Archive';
    case 'about':
      return 'About · Rogue Archive';
    case 'not-found':
      return 'Page not found · Rogue Archive';
    default:
      return 'Rogue Archive';
  }
}

export function App() {
  const route = resolve(useRoute());
  const { settings } = useSettings();
  const playing = route.name === 'play';
  const page = 'id' in route ? `${route.name}/${route.id}` : route.name;
  const title = titleFor(route);
  const shown = useRef(page);

  useEffect(() => {
    document.title = title;
  }, [title]);

  useEffect(() => {
    applyThemeColor(settings.theme, playing);
  }, [settings.theme, playing]);

  useEffect(() => {
    if (shown.current === page) return;
    shown.current = page;
    if (playing) return;
    window.scrollTo({ top: 0 });
    // A new page: start from its heading, so that screen readers say where we are.
    const heading = document.querySelector<HTMLElement>('main h1');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }, [page, playing]);

  // The play screen owns the whole viewport: no site chrome around a game.
  if (route.name === 'play') return <PlayPage gameId={route.id} />;

  return (
    <div className="site">
      <SiteHeader route={route} />
      <main id="main" tabIndex={-1}>
        {route.name === 'library' && <LibraryPage />}
        {route.name === 'game' && <GameDetailPage gameId={route.id} />}
        {route.name === 'settings' && <SettingsPage />}
        {route.name === 'about' && <AboutPage />}
        {route.name === 'not-found' && <NotFoundPage />}
      </main>
      {route.name === 'library' || route.name === 'game' ? <InstallNotice /> : null}
      <SiteFooter />
    </div>
  );
}
