// The search box used above a staff list (Financeiro, Estoque, Relatórios,
// Reengajamento…). Filtering is client-side: pair it with buscaCombina()
// from utils/format, which ignores case and accents.
export default function CampoBusca({
  valor,
  onChange,
  placeholder,
  className = 'w-full sm:w-64',
}: {
  valor: string;
  onChange: (valor: string) => void;
  placeholder: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
      >
        <circle cx="9" cy="9" r="6" />
        <path d="m14 14 4 4" strokeLinecap="round" />
      </svg>
      <input
        type="search"
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full rounded border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-sm focus:border-slate-500 focus:outline-none"
      />
    </div>
  );
}
