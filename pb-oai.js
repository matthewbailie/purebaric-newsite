/* ChatGPT Ads (OpenAI) measurement pixel: event helper.
 *
 * The SDK itself is loaded by the inline snippet at the top of <head> on every public page
 * (never /admin). That snippet applies the same gate as /pb-metrics.js: with GPC, DNT, the
 * /privacy opt-out, or on a test run (?pbtest=1, ?internal=1 / pb_internal, a non-production
 * host) it loads nothing, and window.oaiq is a no-op stub, so every call below is harmless.
 * This helper also refuses to measure whenever PBMetrics.isBlocked() is true, which covers a
 * session switched off mid-page by the owner's own email (test-exclusion R2, R3).
 *
 * Only two events are sent, each once, only after the server confirmed success:
 *   lead_created           a contact, waitlist or out-of-area waitlist form was accepted
 *   appointment_scheduled  the /book step-2 delivery request was accepted
 * Call shape (developers.openai.com/ads/measurement-pixel):
 *   oaiq("measure", event, { type: "customer_action" }, { event_id })
 *
 * PRIVACY: the event data is only { type }. Never add names, emails, phones, addresses, ZIPs,
 * notes or any form value, and never add hashed user matching (the "user" object on init).
 */
(function (window) {
  var EVENTS = { lead_created: 1, appointment_scheduled: 1 };
  var optedOutNow = false;
  var seq = 0;

  // Unique per event: crypto.randomUUID, else getRandomValues, else time + counter + Math.random.
  function eventId() {
    try {
      var c = window.crypto;
      if (c && typeof c.randomUUID === 'function') return c.randomUUID();
      if (c && typeof c.getRandomValues === 'function') {
        var b = new Uint8Array(16);
        c.getRandomValues(b);
        var s = '';
        for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
        return s + '-' + (++seq);
      }
    } catch (e) {}
    return 'e' + Date.now().toString(36) + '-' + (++seq) + '-' + Math.random().toString(36).slice(2, 10);
  }

  window.trackPurebaricOai = function (name) {
    try {
      if (optedOutNow || !EVENTS[name] || typeof window.oaiq !== 'function') return;
      var m = window.PBMetrics;
      if (m && typeof m.isBlocked === 'function' && m.isBlocked()) return;
      window.oaiq('measure', name, { type: 'customer_action' }, { event_id: eventId() });
    } catch (e) {}
  };

  // /privacy "Turn off analytics on this device": also switch the pixel's consent off and stop
  // sending events for the rest of this page view. Later page views never load the SDK.
  try {
    var decline = window.declinePurebaricAnalytics;
    if (typeof decline === 'function') {
      window.declinePurebaricAnalytics = function () {
        optedOutNow = true;
        try { if (typeof window.oaiq === 'function') window.oaiq('consent', false); } catch (e) {}
        return decline.apply(this, arguments);
      };
    }
  } catch (e) {}
})(typeof window !== 'undefined' ? window : this);
