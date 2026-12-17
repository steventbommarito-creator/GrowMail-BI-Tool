import Checkout from '../_components/Checkout';

export default async function CheckoutPage({ searchParams }) {
  const { handoff } = await searchParams;
  return <Checkout token={typeof handoff === 'string' ? handoff : ''} />;
}
