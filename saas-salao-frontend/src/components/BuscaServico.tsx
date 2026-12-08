// The serviço search box used next to every serviço list or picker. Staff
// screens use the default look; the página pública passes its own className.
export default function BuscaServico({
  valor,
  onChange,
  className = 'w-full rounded border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-500 focus:outline-none',
}: {
  valor: string;
  onChange: (valor: string) => void;
  className?: string;
}) {
  return (
    <input
      type="search"
      value={valor}
      onChange={(e) => onChange(e.target.value)}
      placeholder="Buscar serviço"
      aria-label="Buscar serviço"
      className={className}
    />
  );
}
