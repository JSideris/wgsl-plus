import { isPageId, mountChrome, type PageId } from '../components/chrome';

function initChrome(): void {
	const rawPage = document.body?.dataset?.page;
	const activePage: PageId = isPageId(rawPage) ? rawPage : 'home';
	mountChrome(activePage, document);
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', initChrome, { once: true });
} else {
	initChrome();
}
