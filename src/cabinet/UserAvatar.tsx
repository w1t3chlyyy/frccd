import { useState } from 'react';
import { User as UserIcon } from 'lucide-react';

export function UserAvatar({
  src,
  fallback,
  className = '',
  textClassName = '',
}: {
  src?: string | null;
  fallback: string;
  className?: string;
  textClassName?: string;
}) {
  const [failed, setFailed] = useState(false);
  const letter = fallback.trim().charAt(0).toUpperCase();

  return (
    <span
      className={`overflow-hidden bg-[#F26522]/15 text-[#ff6b00] flex items-center justify-center font-semibold shrink-0 ${className}`}
    >
      {src && !failed ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span className={textClassName}>{letter || <UserIcon className="w-3.5 h-3.5" />}</span>
      )}
    </span>
  );
}
