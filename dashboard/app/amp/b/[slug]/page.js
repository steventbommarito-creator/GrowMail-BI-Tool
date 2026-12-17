import Builder from '../../_components/Builder';

export default async function BuilderPage({ params }) {
  const { slug } = await params;
  return <Builder partner={slug} />;
}
