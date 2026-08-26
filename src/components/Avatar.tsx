import { safeImageUrl } from "./safeImageUrl";

interface AvatarProps {
  src: string;
  name: string;
  size?: "sm" | "md" | "lg";
}

export function Avatar({ src, name, size = "md" }: AvatarProps) {
  const safeSource = safeImageUrl(src);
  return (
    <span className={`avatar avatar--${size}`} aria-hidden="true">
      <span className="avatar__fallback">{name.trim().slice(0, 1) || "X"}</span>
      {safeSource ? (
        <img
          src={safeSource}
          alt=""
          width={size === "lg" ? 84 : size === "md" ? 52 : 40}
          height={size === "lg" ? 84 : size === "md" ? 52 : 40}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
      ) : null}
    </span>
  );
}
