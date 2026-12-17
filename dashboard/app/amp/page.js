import Link from 'next/link';

export default function AmpHome() {
  return (
    <div className="root home" data-mode="light">
      <p className="sample">Prototype with sample pricing</p>
      <h1>Direct mail order builder</h1>
      <p className="lead">Pick an area, compare EDDM, Saturation and Discount Zones, and hand the order to checkout. Each partner has its own prices and look.</p>
      <div className="doors">
        <Link href="/amp/b/growmail" className="card"><h2>GrowMail builder</h2><p>GrowMail makes and mails everything.</p></Link>
        <Link href="/amp/b/sunrise" className="card"><h2>Sunrise Print Co. builder</h2><p>A made-up partner that prints its own EDDM and Saturation, and resells Discount Zones.</p></Link>
        <Link href="/amp/admin" className="card"><h2>Admin</h2><p>Prices, floors, branding, the Google Maps key and orders.</p></Link>
      </div>
    </div>
  );
}
