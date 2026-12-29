const faqs = [
  {
    question: 'Is it free?',
    answer: 'Yes. RoutePilot is free to use and does not require an account or API key. Public address lookup and routing services have fair-use limits.',
  },
  {
    question: 'How accurate is it?',
    answer: 'When OSRM road routing is available, RoutePilot uses estimated road distances and drive times from OpenStreetMap data. Times do not include live traffic. If road routing is unavailable, totals are clearly labeled approximate straight-line estimates, not road-accurate directions.',
  },
  {
    question: 'Round trip vs one-way?',
    answer: 'Round trip returns to the starting address. Fastest open route can finish at the last optimized stop. Fixed final address keeps the last address you entered as the endpoint. The first address always remains the start.',
  },
  {
    question: 'How do I navigate a long route in Google Maps?',
    answer: 'Use the Google Maps route links above the map. Long routes are split into numbered parts that work better on phones; open them in order because each part starts where the previous part ends.',
  },
  {
    question: 'Is my data stored?',
    answer: 'If you are not signed in, RoutePilot does not save your routes on its server. If you sign in with your email, every route you optimize is saved to your account so you can open it on any device. Each saved route is kept for 30 days after you last open it, and you can delete any saved route at any time. Successful address lookups are cached in your browser. Address requests go to OpenStreetMap Nominatim and OSRM; site analytics are also loaded. Google receives route addresses only when you open a Google Maps link.',
  },
];

export function SeoContent() {
  return (
    <section className="seo-content" aria-label="Route optimization guide and frequently asked questions">
      <div className="seo-content-inner">
        <details className="seo-accordion" aria-labelledby="how-route-optimization-works">
          <summary><h2 id="how-route-optimization-works">How route optimization works</h2></summary>
          <div className="seo-accordion-content">
            <p>
              To optimize a route for multiple addresses, enter your starting address first, then add
              your destinations. RoutePilot keeps the first address as the route start and reorders
              the remaining stops to find the best route between multiple addresses by estimated
              drive time. Choose a round trip, a fastest open route, or a fixed final address. This
              free route optimization makes planning a list of stops simpler without changing your
              starting point.
            </p>
          </div>
        </details>
        <details className="seo-accordion" aria-labelledby="optimize-stops-from-csv">
          <summary><h2 id="optimize-stops-from-csv">Optimize up to 50 stops from a CSV</h2></summary>
          <div className="seo-accordion-content">
            <p>
              RoutePilot is a CSV route optimizer as well as a multi-stop route planner. Upload a CSV
              or TXT file with one address per line or in an address column. It detects common CSV
              address columns and supports up to 50 destinations plus the starting address. Check
              your address list, choose how the route should end, and optimize.
            </p>
          </div>
        </details>
        <details className="seo-accordion" aria-labelledby="routepilot-faq">
          <summary><h2 id="routepilot-faq">RoutePilot FAQ</h2></summary>
          <div className="seo-accordion-content">
            {faqs.map(({ question, answer }) => (
              <article className="seo-faq-item" key={question}>
                <h3>{question}</h3>
                <p>{answer}</p>
              </article>
            ))}
          </div>
        </details>
      </div>
    </section>
  );
}
