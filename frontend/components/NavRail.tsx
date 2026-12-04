// Slim left nav rail — collapsed on phones (hidden below sm:) per the
// responsive spec. Only "Support" exists since there's no working
// "Requests" page in this app to link to.
export default function NavRail() {
  return (
    <nav className="hidden sm:flex w-56 shrink-0 flex-col gap-1 border-r border-line bg-panel px-3 py-5">
      <div className="flex items-center gap-2 px-2 pb-5">
        <svg viewBox="0 0 24 24" className="h-5 w-5 text-ink" fill="none" aria-hidden="true">
          <path
            d="M7 17a4 4 0 0 1-1-7.874 5 5 0 0 1 9.584-2.064A4.5 4.5 0 0 1 17 17H7Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
        <span className="font-semibold text-ink text-sm">Nimbus</span>
      </div>

      <a
        href="#"
        aria-current="page"
        className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm bg-panel-hover text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <path
            d="M4 12a8 8 0 1 1 3.6 6.69L4 20l1.31-3.6A7.96 7.96 0 0 1 4 12Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
        Support
      </a>
    </nav>
  );
}
