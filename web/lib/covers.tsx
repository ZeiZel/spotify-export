import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  cacheBlob,
  discoverCoverViaOembed,
  fetchAndCacheCover,
  getUriCover,
  rememberUriCover,
} from './cache';

interface CoverRegistryValue {
  /** Called by <Cover> when an image for a resource actually arrived. */
  registerArrival: (uris: string[], remoteUrl: string) => void;
  /** Version bumped when a previously missing cover becomes available. */
  version: number;
}

const CoverRegistry = createContext<CoverRegistryValue>({
  registerArrival: () => {},
  version: 0,
});

export function CoverProvider({ children }: { children: React.ReactNode }) {
  const [version, setVersion] = useState(0);
  const registerArrival = useCallback((uris: string[], remoteUrl: string) => {
    if (!remoteUrl || !uris.length) return;
    void (async () => {
      let changed = false;
      const local = await fetchAndCacheCover(remoteUrl);
      if (!local) return;
      for (const uri of uris.filter(Boolean)) {
        const known = await getUriCover(uri);
        if (known !== remoteUrl) {
          await rememberUriCover(uri, remoteUrl);
          changed = true;
        }
      }
      if (changed) setVersion((v) => v + 1);
    })();
  }, []);

  const value = useMemo(() => ({ registerArrival, version }), [registerArrival, version]);
  return <CoverRegistry.Provider value={value}>{children}</CoverRegistry.Provider>;
}

export function useCoverRegistry() {
  return useContext(CoverRegistry);
}

/**
 * Resolves a cover from:
 *   1. the entity's own URL (cached locally in IndexedDB / Cache API)
 *   2. a cover remembered for one of its related Spotify URIs (album / artist / playlist)
 *   3. the public oEmbed endpoint via the local Bun server (lazy discovery)
 *   4. an image that later arrives for a related resource (event-driven recovery)
 */
export function useCover(
  primaryUrl: string | null | undefined,
  relatedUris: (string | null | undefined)[] = [],
  ownUri?: string | null,
): string | null {
  const registry = useCoverRegistry();
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const urisKey = relatedUris.filter(Boolean).join('|');
  const candidatesKey = [primaryUrl, ownUri, urisKey, registry.version].join('|');

  useEffect(() => {
    let alive = true;
    const uris = urisKey ? urisKey.split('|') : [];

    (async () => {
      // 1. Own URL
      if (primaryUrl) {
        const hit = await fetchAndCacheCover(primaryUrl);
        if (hit && alive) { setLocalUrl(hit); return; }
      }

      // 2. Covers learned from related resources that already loaded
      for (const uri of [...uris, ownUri].filter(Boolean) as string[]) {
        const remembered = await getUriCover(uri);
        if (remembered) {
          const hit = await fetchAndCacheCover(remembered);
          if (hit && alive) { setLocalUrl(hit); return; }
        }
      }

      // 3. Lazy discovery from public oEmbed metadata, using any known URI
      for (const uri of [ownUri, ...uris].filter(Boolean) as string[]) {
        const discovered = await discoverCoverViaOembed(uri);
        if (!discovered || !alive) continue;
        const hit = await fetchAndCacheCover(discovered);
        if (hit) {
          await rememberUriCover(uri, discovered);
          if (alive) { setLocalUrl(hit); return; }
        }
      }

      if (alive) setLocalUrl(null);
    })();

    return () => { alive = false; };
  }, [candidatesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return localUrl;
}

interface CoverProps {
  url?: string | null;
  uris?: (string | null | undefined)[];
  ownUri?: string | null;
  alt: string;
  className?: string;
  rounded?: 'square' | 'round';
}

export function Cover({ url, uris = [], ownUri, alt, className = '', rounded = 'square' }: CoverProps) {
  const localUrl = useCover(url, uris, ownUri);
  const { registerArrival } = useCoverRegistry();
  const [failed, setFailed] = useState(false);

  useEffect(() => { setFailed(false); }, [url, localUrl]);

  return (
    <div className={`cover cover--${rounded} ${className}`} data-cached={localUrl ? 'true' : 'false'}>
      {localUrl && !failed ? (
        <img
          src={localUrl}
          alt={alt}
          loading="lazy"
          decoding="async"
          onLoad={() => registerArrival([ownUri, ...uris].filter(Boolean) as string[], url ?? localUrl)}
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="cover__placeholder" aria-label={alt}>
          <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M9 18V5l12-2v13" />
            <circle cx="6" cy="18" r="3" />
            <circle cx="18" cy="16" r="3" />
          </svg>
        </div>
      )}
    </div>
  );
}
