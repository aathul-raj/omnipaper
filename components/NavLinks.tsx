'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Books, MagnifyingGlass, Scroll, TrendUp } from './icons';

const LINKS = [
  { href: '/feed', label: 'For you', Icon: Scroll },
  { href: '/trending', label: 'Trending', Icon: TrendUp },
  { href: '/library', label: 'Library', Icon: Books },
  { href: '/search', label: 'Search', Icon: MagnifyingGlass },
];

export function NavLinks({ variant }: { variant: 'side' | 'tabs' }) {
  const path = usePathname();
  return (
    <>
      {LINKS.map(({ href, label, Icon }) => {
        const current = path === href || path.startsWith(`${href}/`);
        return (
          <Link key={href} href={href} aria-current={current ? 'page' : undefined} prefetch={false}>
            <Icon size={variant === 'side' ? 20 : 22} weight={current ? 'fill' : 'regular'} />
            <span className="nav-label">{label}</span>
          </Link>
        );
      })}
    </>
  );
}
