import { useEffect, useRef, useState } from 'react';
import { Home, Loader2, LocateFixed, MapPin, X } from 'lucide-react';

export default function StopSearchInput({
  label,
  value,
  onSelect,
  onUseCurrentLocation,
  locating = false,
  biasCoords = null,
  placeholder = 'Haltestelle, Straße + Hausnr. oder Bahnhof',
  dotClass = 'bg-neutral-900',
}) {
  const [query, setQuery] = useState(value?.name || '');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const wrapperRef = useRef(null);

  useEffect(() => {
    setQuery(value?.name || '');
  }, [value?.id, value?.name]);

  useEffect(() => {
    function handleClickOutside(e) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ q: trimmed });
        if (Array.isArray(biasCoords) && biasCoords.length === 2) {
          params.set('lat', String(biasCoords[0]));
          params.set('lng', String(biasCoords[1]));
        }
        const res = await fetch(`/api/stops?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error('Search failed');
        const data = await res.json();
        setResults(data.stops || []);
      } catch (err) {
        if (err.name !== 'AbortError') setResults([]);
      } finally {
        setLoading(false);
      }
    }, 240);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, open, biasCoords]);

  return (
    <div ref={wrapperRef} className="relative">
      <div className="stop-input-row flex min-h-[48px] items-center gap-2.5 rounded-lg border border-[#d7e2ee] bg-white px-3 py-1.5 transition focus-within:border-[#042449]">
        <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
        <span className="w-12 shrink-0 text-xs font-medium text-[#6989ab]">{label}</span>
        <input
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent text-sm font-medium text-[#042449] outline-none placeholder:font-normal placeholder:text-[#6989ab]/80"
        />
        {loading || locating ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#6989ab]" />
        ) : (
          <div className="flex shrink-0 items-center gap-1">
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setResults([]);
                  onSelect?.(null);
                  setOpen(true);
                }}
                className="icon-btn flex h-8 w-8 items-center justify-center rounded text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
                aria-label="Eingabe löschen"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            {onUseCurrentLocation && (
              <button
                type="button"
                onClick={onUseCurrentLocation}
                className="icon-btn flex h-8 w-8 items-center justify-center rounded text-[#042449] transition hover:bg-[#eef3f8]"
                title="Aktuellen Standort verwenden"
                aria-label="Aktuellen Standort verwenden"
              >
                <LocateFixed className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {open && (results.length > 0 || (query.trim().length >= 2 && !loading)) && (
        <div className="absolute right-0 left-0 z-[600] mt-1 max-h-64 overflow-y-auto rounded-lg border border-neutral-200 bg-white py-1 shadow-lg">
          {results.length === 0 ? (
            <div className="px-3 py-3 text-center text-xs text-neutral-500">
              Kein Treffer für „{query}“
            </div>
          ) : (
            results.map((stop) => {
              const isAddress = stop.type === 'singlehouse' || stop.type === 'street';
              return (
                <button
                  key={stop.id}
                  type="button"
                  onClick={() => {
                    onSelect(stop);
                    setQuery(stop.name);
                    setOpen(false);
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-neutral-50"
                >
                  {isAddress ? (
                    <Home className="h-3.5 w-3.5 shrink-0 text-neutral-500" />
                  ) : (
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-neutral-500" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-neutral-900">{stop.name}</div>
                    <div className="text-[11px] text-neutral-500">
                      {isAddress ? 'Adresse' : stop.type === 'poi' ? 'Ort' : 'Haltestelle'}
                      {stop.locality ? ` · ${stop.locality}` : ''}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
