import { useRef, type ButtonHTMLAttributes, type PointerEvent, type ReactNode } from "react";

interface StampButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  children: ReactNode;
  isLoading?: boolean;
  fullWidth?: boolean;
}

export function StampButton({
  children,
  isLoading = false,
  fullWidth = false,
  className = "",
  onPointerMove,
  onPointerLeave,
  disabled,
  ...rest
}: StampButtonProps) {
  const hostRef = useRef<HTMLDivElement>(null);

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const host = hostRef.current;
    if (host && !disabled) {
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const px = (e.clientX - rect.left) / rect.width;
        const py = (e.clientY - rect.top) / rect.height;
        const rx = (0.5 - py) * 9;
        const ry = (px - 0.5) * 11;
        host.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
        host.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
        host.style.setProperty("--rx", `${rx.toFixed(2)}deg`);
        host.style.setProperty("--ry", `${ry.toFixed(2)}deg`);
      }
    }
    onPointerMove?.(e);
  };

  const handlePointerLeave = (e: PointerEvent<HTMLButtonElement>) => {
    const host = hostRef.current;
    if (host) {
      host.style.setProperty("--mx", "38%");
      host.style.setProperty("--my", "16%");
      host.style.setProperty("--rx", "0deg");
      host.style.setProperty("--ry", "0deg");
    }
    onPointerLeave?.(e);
  };

  return (
    <div
      ref={hostRef}
      className={`rg-stamp-housing${isLoading ? " is-loading" : ""}${fullWidth ? " is-full" : ""}`}
    >
      <div className="rg-stamp-well">
        <button
          {...rest}
          type={rest.type ?? "button"}
          disabled={disabled}
          aria-busy={isLoading || undefined}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          className={`rg-stamp-btn pq-font-brand${className ? ` ${className}` : ""}`}
        >
          <span className="rg-stamp-skirt" aria-hidden="true" />
          <span className="rg-stamp-cap">
            <span className="rg-stamp-grain" aria-hidden="true" />
            <span className="rg-stamp-sheen" aria-hidden="true" />
            <span className="rg-stamp-glint" aria-hidden="true" />
            <span className="rg-stamp-content">{children}</span>
          </span>
        </button>
      </div>
    </div>
  );
}

