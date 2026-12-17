import './amp.css';

export const metadata = {
  title: 'Direct Mail Order Builder',
  description: 'Choose your area, compare mailing options and get a price.',
  robots: { index: false, follow: false },
};

export default function AmpLayout({ children }) {
  return <div className="amp">{children}</div>;
}
