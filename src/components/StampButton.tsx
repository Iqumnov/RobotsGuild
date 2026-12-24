import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type PointerEvent,
  type ReactNode,
} from "react";
import type { Stamp3DController } from "./StampButton3D";

interface StampButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  children: ReactNode;
  label?: string;
  isLoading?: boolean;
  fullWidth?: boolean;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function StampButton({
  children,
  label = "Разобрать",
  isLoading = false,
  fullWidth = false,
  className = "",
  onPointerMove,
  onPointerLeave,
  onPointerEnter,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  onClick,
  disabled,
  ...rest
}: StampButtonProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctrlRef = useRef<Stamp3DController | null>(null);
  const [webglReady, setWebglReady] = useState(false);
  const [webglFailed, setWebglFailed] = useState(() => prefersReducedMotion());

  // Lazy-load Three.js PBR engine so initial bundle stays lean & fast
  useEffect(() => {
    if (webglFailed || fullWidth) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;

    import("./StampButton3D")
      .then(({ mountStampButton3D }) => {
        if (cancelled) return;
        const ctrl = mountStampButton3D(canvas, label, () => {
          setWebglReady(false);
          setWebglFailed(true);
        });
        if (!ctrl) {
          setWebglFailed(true);
          return;
        }
        ctrl.setLoading(isLoading);
        ctrl.setDisabled(Boolean(disabled));
        ctrlRef.current = ctrl;
        setWebglReady(true);
      })
      .catch(() => {
        if (!cancelled) setWebglFailed(true);
      });

    return () => {
      cancelled = true;
      ctrlRef.current?.dispose();
      ctrlRef.current = null;
      setWebglReady(false);
    };
  }, [webglFailed, fullWidth]);

  useEffect(() => {
    ctrlRef.current?.setLabel(label);
  }, [label]);

  useEffect(() => {
    ctrlRef.current?.setLoading(isLoading);
  }, [isLoading]);

  useEffect(() => {
    ctrlRef.current?.setDisabled(Boolean(disabled));
  }, [disabled]);

  const handlePointerEnter = (e: PointerEvent<HTMLButtonElement>) => {
    ctrlRef.current?.setHovered(true);
    onPointerEnter?.(e);
  };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const px = (e.clientX - rect.left) / rect.width;
      const py = (e.clientY - rect.top) / rect.height;

      if (ctrlRef.current) {
        ctrlRef.current.setPointerNormalized(px * 2 - 1, py * 2 - 1);
      }

      const host = hostRef.current;
      if (host && !disabled) {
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
    ctrlRef.current?.setHovered(false);
    ctrlRef.current?.setPressed(false);
    const host = hostRef.current;
    if (host) {
      host.style.setProperty("--mx", "38%");
      host.style.setProperty("--my", "16%");
      host.style.setProperty("--rx", "0deg");
      host.style.setProperty("--ry", "0deg");
    }
    onPointerLeave?.(e);
  };

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (!disabled) ctrlRef.current?.setPressed(true);
    onPointerDown?.(e);
  };

  const handlePointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    ctrlRef.current?.setPressed(false);
    onPointerUp?.(e);
  };

  const handlePointerCancel = (e: PointerEvent<HTMLButtonElement>) => {
    ctrlRef.current?.setPressed(false);
    onPointerCancel?.(e);
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!disabled) ctrlRef.current?.triggerStampPulse();
    onClick?.(e);
  };

  const show3D = !webglFailed && !fullWidth;

  if (show3D) {
    return (
      <div
        className={`rg-stamp-3d-stage${webglReady ? " is-ready" : ""}${isLoading ? " is-loading" : ""}`}
      >
        <canvas
          ref={canvasRef}
          className="rg-stamp-3d-canvas"
          width={320}
          height={148}
          aria-hidden="true"
        />

        {/* Instant CSS fallback shown only until WebGL initializes */}
        {!webglReady && (
          <div
            ref={hostRef}
            className={`rg-stamp-housing rg-stamp-fallback${isLoading ? " is-loading" : ""}`}
            aria-hidden="true"
          >
            <div className="rg-stamp-well">
              <div className="rg-stamp-btn pq-font-brand">
                <span className="rg-stamp-skirt" />
                <span className="rg-stamp-cap">
                  <span className="rg-stamp-grain" />
                  <span className="rg-stamp-sheen" />
                  <span className="rg-stamp-content">{children}</span>
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Native accessible button overlay synced directly with the 3D keycap */}
        <button
          {...rest}
          type={rest.type ?? "button"}
          disabled={disabled}
          aria-busy={isLoading || undefined}
          onPointerEnter={handlePointerEnter}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onClick={handleClick}
          className={`rg-stamp-hit pq-font-brand${className ? ` ${className}` : ""}`}
        >
          <span className="sr-only">{children}</span>
        </button>
      </div>
    );
  }

  // Full CSS 9-layer fallback (no WebGL / reduced motion / fullWidth)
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
          onPointerEnter={handlePointerEnter}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onClick={handleClick}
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
