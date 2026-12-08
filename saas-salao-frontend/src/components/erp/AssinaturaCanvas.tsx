import { useEffect, useRef, useState } from 'react';

// Quadro para a cliente assinar com o dedo (tablet/celular) ou mouse.
// Devolve um PNG em data URL; vazio enquanto ninguém desenhou.
export default function AssinaturaCanvas({ onChange }: { onChange: (png: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const desenhando = useRef(false);
  const [vazio, setVazio] = useState(true);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#0f172a';
  }, []);

  const ponto = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * e.currentTarget.width) / r.width, y: ((e.clientY - r.top) * e.currentTarget.height) / r.height };
  };

  const inicio = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = e.currentTarget.getContext('2d');
    if (!ctx) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    desenhando.current = true;
    const p = ponto(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!desenhando.current) return;
    const ctx = e.currentTarget.getContext('2d');
    if (!ctx) return;
    const p = ponto(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    if (vazio) setVazio(false);
  };
  const fim = () => {
    if (!desenhando.current) return;
    desenhando.current = false;
    if (ref.current && !vazio) onChange(ref.current.toDataURL('image/png'));
  };
  const limpar = () => {
    const c = ref.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setVazio(true);
    onChange(null);
  };

  return (
    <div>
      <canvas
        ref={ref}
        width={600}
        height={180}
        onPointerDown={inicio}
        onPointerMove={move}
        onPointerUp={fim}
        onPointerLeave={fim}
        aria-label="Área de assinatura"
        className="w-full touch-none rounded border border-dashed border-slate-400 bg-white"
      />
      <div className="mt-1 flex justify-between text-xs text-slate-500">
        <span>{vazio ? 'Assine dentro do quadro' : 'Assinatura registrada'}</span>
        <button type="button" onClick={limpar} className="hover:underline">limpar</button>
      </div>
    </div>
  );
}
