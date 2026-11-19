import listeningAvatar from './assets/kee-listening.png';

export function KeeAvatar({
  size,
  className,
  alt = ''
}: {
  size: number;
  className?: string;
  alt?: string;
}) {
  return <img className={className} src={listeningAvatar} width={size} height={size} alt={alt} />;
}
