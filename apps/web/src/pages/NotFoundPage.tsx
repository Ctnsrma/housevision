import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <main id="main" className="page">
      <h1>Page not found</h1>
      <p><Link to="/projects">Go to your projects</Link></p>
    </main>
  );
}
