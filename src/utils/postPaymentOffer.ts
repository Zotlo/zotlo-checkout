import { getActivePostPaymentOffer, setFormLoading, ZOTLO_GLOBAL } from "./index";
import type { FormConfig, IZotloCardParams, IZotloCheckoutParams, OffersObject, PaymentDetail } from "../lib/types";
import { createPostPaymentOffersPage } from "../lib/create";
import { endPaymentSession, getPaymentDetail } from "./sendPayment";
import { CheckoutAPI } from "./api";
import { Logger, toCapturableError } from "../lib/logger";

/**
 * Sends the user's decision for a post payment offer.
 *
 * The response uses the same envelope as /payment/checkout, but the offer is
 * charged synchronously (no 3DS redirect), so success is simply the absence of
 * an error code. The XHR layer resolves on 4xx/5xx too, hence the manual check.
 *
 * Errors are reported through onOfferFail rather than onFail: the payment itself
 * already succeeded at this point, only the offer did not go through.
 */
export async function sendOfferDecision(payload: {
  offer: OffersObject;
  /** Position of the offer within the payment detail offers, starting from 0 */
  offerIndex: number;
  /** Length of the payment detail offers */
  offerCount: number;
  decision: boolean;
  params: IZotloCheckoutParams | IZotloCardParams;
}) {
  const { offer, decision, params } = payload;
  /** Lets the merchant tell which of the offers failed */
  const offerPosition = { offerIndex: payload.offerIndex, offerCount: payload.offerCount };

  try {
    // The offer belongs to the session the payment was made in; a renewed session
    // would not know it, so an expired session is reported as a failed offer instead
    const response = await CheckoutAPI.post('/payment/offer', {
      offerId: offer.offerId,
      decision
    }, { renewSession: false });

    if (response?.meta?.errorCode) {
      params.events?.onOfferFail?.({ message: response.meta?.message, data: offer, ...offerPosition });
      Logger.captureException(toCapturableError(response));
      return false;
    }

    return true;
  } catch (e: any) {
    // Network / timeout, same message fallback shape as the payment requests
    params.events?.onOfferFail?.({
      message: e?.meta?.message || 'Post payment offer request failed',
      data: offer,
      ...offerPosition
    });
    Logger.captureException(e);
    return false;
  }
}

/**
 * Renders the post payment offers page and takes over the rest of the success
 * flow. The offers are presented one after another: every decision is sent,
 * then the payment detail is fetched again and the next undecided offer is
 * presented. Once none is left the payment session is closed and control goes
 * back through onComplete so the success page can be shown.
 *
 * Returns false when there is nothing to offer or the first page could not be
 * mounted, in which case the caller keeps the original flow.
 */
export function handlePostPaymentOffers(payload: {
  config: FormConfig;
  params: IZotloCheckoutParams | IZotloCardParams;
  paymentDetail: PaymentDetail;
  onComplete: (paymentDetail: PaymentDetail) => Promise<void>;
}) {
  const { config, params, onComplete } = payload;
  /** Refetched after every decision, so prices, used flags and offer transactions stay current */
  let currentDetail = payload.paymentDetail;
  /** Decided offers are never presented again, even before the detail marks them used */
  const decidedOfferIds = new Set<number>();

  function getNextOffer() {
    return getActivePostPaymentOffer({ config, paymentDetail: currentDetail, excludeOfferIds: decidedOfferIds });
  }

  const activeOffer = getNextOffer();

  if (!activeOffer) return false;

  /** Closes the payment session and hands the rest of the success flow back to the caller */
  async function finishOffers() {
    endPaymentSession({ config, params });
    setFormLoading(false);

    await onComplete(currentDetail);
  }

  /**
   * Reads the state the last decision left behind. Bound to the payment's
   * session, and silent: the payment itself already succeeded, so a failed
   * lookup is recorded instead of being reported through onFail.
   */
  async function refreshPaymentDetail() {
    const detail = await getPaymentDetail(params, { renewSession: false, silent: true })
      .catch((e) => {
        Logger.captureException(e);
        return null;
      });

    if (detail) currentDetail = detail;

    return !!detail;
  }

  /** Presents the next undecided offer, or ends the flow once none is left */
  async function continueOffers() {
    const nextOffer = getNextOffer();

    if (nextOffer && presentOffer(nextOffer.index)) {
      setFormLoading(false);
      return;
    }

    return finishOffers();
  }

  /**
   * Renders one offer and owns its decision. Offers are paired with their
   * settings by position, so presenting a following offer is only a new call
   * with the next index.
   */
  function presentOffer(offerIndex: number) {
    const offer = currentDetail?.offers?.[offerIndex];

    if (!offer) return false;
    if (!createPostPaymentOffersPage({ config, paymentDetail: currentDetail, offerIndex })) return false;

    const form = ZOTLO_GLOBAL.formElement;
    const acceptButton = form?.querySelector('[data-offer-accept]') as HTMLButtonElement;
    const declineButton = form?.querySelector('[data-offer-decline]') as HTMLButtonElement;

    // Without both actions the user could never leave this screen
    if (!acceptButton || !declineButton) return false;

    let isDeciding = false;

    function destroyOfferEvents() {
      acceptButton.removeEventListener('click', handleAccept);
      declineButton.removeEventListener('click', handleDecline);
    }

    /** Locks the screen synchronously, before the browser can paint a second click */
    function lockOfferActions() {
      destroyOfferEvents();
      acceptButton.disabled = true;
      declineButton.disabled = true;
      setFormLoading(true);
    }

    async function decide(decision: boolean) {
      if (isDeciding) return;
      isDeciding = true;
      lockOfferActions();

      const isSuccessful = await sendOfferDecision({
        offer: offer!,
        // Position within the full list, so it does not shift once answered offers are skipped
        offerIndex,
        offerCount: currentDetail?.offers?.length || 0,
        decision,
        params
      });

      // A failed offer is not answered on the backend and could be tried again,
      // but it is not presented twice: the flow moves on to the next offer
      decidedOfferIds.add(Number(offer!.offerId));

      // The last answer of a one link session deletes it on the backend, so a
      // detail request would be rejected. A decline adds no transaction, so the
      // detail in hand is what the success page needs.
      if (isSuccessful && !decision && !getNextOffer()) return finishOffers();

      // The fresh detail carries the transaction of an accepted offer, and after a
      // failed request it tells whether the offer got charged or answered anyway.
      // Without it (session expired or deleted) the flow ends with the last known state.
      if (!(await refreshPaymentDetail())) return finishOffers();

      return continueOffers();
    }

    const handleAccept = () => decide(true);
    const handleDecline = () => decide(false);

    acceptButton.addEventListener('click', handleAccept);
    declineButton.addEventListener('click', handleDecline);

    return true;
  }

  return presentOffer(activeOffer.index);
}
