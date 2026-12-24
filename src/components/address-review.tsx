import { useEffect, useRef, useState } from 'react';
import type { AddressReview, ReviewChoices } from '../address-suggestions';

export function AddressReviewPanel({ reviews, online, onConfirm, onEdit }: {
  reviews: AddressReview[];
  online: boolean;
  onConfirm: (choices: ReviewChoices) => void;
  onEdit: () => void;
}) {
  const [choices, setChoices] = useState<ReviewChoices>({});
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const complete = reviews.every((review) => Object.hasOwn(choices, review.original));
  return <section className="address-review" aria-labelledby="address-review-heading" data-testid="address-review">
    <h2 id="address-review-heading" ref={heading} tabIndex={-1}>Confirm possible address matches</h2>
    <p>The original address wasn’t found. Check each possible match before using it. RoutePilot will not change an address without your confirmation.</p>
    <form onSubmit={(event) => { event.preventDefault(); if (complete && online) onConfirm(choices); }}>
      {reviews.map((review, index) => <fieldset key={review.original}>
        <legend>{review.isOrigin ? 'Starting address' : review.isFixedEnd ? 'Fixed final address' : 'Destination'}: {review.original}</legend>
        {review.suggestions.map((suggestion, choice) => <div className="address-option" key={`${suggestion.address}-${choice}`}>
          <label><input type="radio" name={`address-choice-${index}`} checked={choices[review.original] === choice} onChange={() => setChoices((current) => ({ ...current, [review.original]: choice }))} />
            <span><strong>{suggestion.address}</strong><small>{suggestion.displayName}</small></span>
          </label>
          <a href={`https://www.openstreetmap.org/?mlat=${suggestion.point.lat}&mlon=${suggestion.point.lon}#map=18/${suggestion.point.lat}/${suggestion.point.lon}`} target="_blank" rel="noopener noreferrer">View location</a>
        </div>)}
        {!review.isOrigin && <label className="skip-address"><input type="radio" name={`address-choice-${index}`} checked={choices[review.original] === -1} onChange={() => setChoices((current) => ({ ...current, [review.original]: -1 }))} /><span>Skip this stop{review.isFixedEnd && <small>The route will change to fastest open route.</small>}</span></label>}
        {review.isOrigin && <p className="microcopy">The first address must remain the start. If this match is incorrect, choose “Edit addresses.”</p>}
      </fieldset>)}
      <p className="microcopy">Confirmed matches update the address list. Repeated entries use the same choice. Only confirmed matches are saved in your lookup cache.</p>
      <div className="action-row"><button className="primary" type="submit" disabled={!complete || !online} data-testid="button-confirm-addresses">Use choices and optimize</button><button className="secondary" type="button" onClick={onEdit}>Edit addresses</button></div>
    </form>
  </section>;
}
