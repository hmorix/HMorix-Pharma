import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';

interface SearchableSelectProps {
  label: string;
  value: string;
  options: string[];
  placeholder?: string;
  allowCustom?: boolean;
  onChange: (val: string) => void;
}

export function SearchableSelect({
  label,
  value,
  options,
  placeholder = 'Select...',
  allowCustom = true,
  onChange
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => opt.toLowerCase().includes(q));
  }, [options, search]);

  return (
    <div ref={wrapperRef} className="relative">
      <label className="mb-1 block text-xs font-semibold text-slate-700">{label}</label>
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          setSearch('');
        }}
        className="flex w-full items-center justify-between rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-left text-sm text-slate-900 shadow-sm transition hover:border-brand-500 focus:border-brand-600 focus:outline-none"
      >
        <span className={value ? 'truncate font-medium' : 'truncate text-slate-400'}>
          {value || placeholder}
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-500 transition ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="animate-scale-in absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
          <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2">
            <Search className="h-3.5 w-3.5 text-slate-400" />
            <input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search..."
              className="w-full bg-transparent text-xs text-slate-900 focus:outline-none"
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} className="text-slate-400">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="max-h-52 overflow-y-auto p-1">
            {filtered.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  onChange(opt);
                  setOpen(false);
                }}
                className={`w-full rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                  opt === value
                    ? 'bg-brand-50 font-bold text-brand-900'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {opt}
              </button>
            ))}

            {filtered.length === 0 && (
              <div className="p-2 text-center text-xs text-slate-500">
                No match found.
                {allowCustom && search.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange(search.trim());
                      setOpen(false);
                    }}
                    className="mt-1.5 block w-full rounded-xl bg-brand-700 py-1.5 font-semibold text-white"
                  >
                    Use &ldquo;{search.trim()}&rdquo;
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
