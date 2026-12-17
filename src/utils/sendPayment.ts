import { getActivePostPaymentOffer, getUserDataForIntegration, handleResponseRedirection, isDLocalIdentityRequired, getDLocalIdentityCountry, setFormLoading, ZOTLO_GLOBAL } from "./index";
import { type FormConfig, PaymentProvider, type IZotloCheckoutParams, type IZotloCardParams, type PaymentDetail, type ProviderConfigs, TrialPackageType, PackageType } from "../lib/types";
import { getGooglePayClient, hasValidApplePayConfig, hasValidGooglePayConfig, isApplePayInsecureDocumentError } from "./loadProviderSdks";
import { CheckoutAPI, type ApiResponse } from "./api";
import { type CheckoutLookup, isCheckoutResultUnknown, recoverCheckoutResult } from "./recoverCheckoutResult";
import { deleteSession, getSession } from "./session";
import { Logger, toCapturableError } from "../lib/logger";
import { COOKIE, getCookie } from "./cookie";
import { FORM_ITEMS } from "../lib/fields";
import { normalizeDLocalIdentity } from "./dLocalIdentity";

const googlePayPopupError = 'failed to open window';

function prepareBillingInfo(formData: Record<string, any>, config: FormConfig) {
  const data = {
    businessName: formData[FORM_ITEMS.BILLING_BUSINESS_NAME.input.name] || '',
    addressLine: formData[FORM_ITEMS.BILLING_ADDRESS_LINE.input.name] || '',
    taxNumber: formData[FORM_ITEMS.BILLING_TAX_ID.input.name] || '',
    country: config.general.countryCode || '',
    city: formData[FORM_ITEMS.BILLING_CITY_TOWN.input.name],
  };

  const hasAnyValue = Object.values(data).some(value => value && value.trim() !== '');

  if (!hasAnyValue) return undefined;

  return data;
}

function preparePayload(payload: {
  providerKey: PaymentProvider;
  formData: Record<string, any>;
  params: IZotloCheckoutParams;
  config: FormConfig
}) {
  const { providerKey, formData, params, config } = payload;
  const { cardExpiration, acceptPolicy = true, cardNumber, cardHolder, cardCVV, saveCard, cardId = 0, dLocalIdentity } = formData || {};
  const { returnUrl } = params || {};
  const showSavedCards = config.general.showSavedCards;
  const [cardExpirationMonth, cardExpirationYear] = cardExpiration?.split("/") || [];
  const isWalletProvider = providerKey === PaymentProvider.APPLE_PAY || providerKey === PaymentProvider.GOOGLE_PAY;

  let data: Record<string, any> = {
    providerKey,
    acceptPolicy,
  };

  if (providerKey === PaymentProvider.CREDIT_CARD) {
    data = cardId
      ? { ...data, cardId }
      : {
        ...data,
        creditCardDetails: {
          cardHolder,
          cardNumber: cardNumber?.replace(/\s/g, '') || '',
          cardExpirationMonth,
          cardExpirationYear: `20${cardExpirationYear}`,
          cardCVV,
        },
        ...(showSavedCards && { saveCard }),
      }
  }

  // Sandbox wallet payments never open the native sheet, so a placeholder token is sent instead
  if (isWalletProvider && !!config?.paymentData?.sandboxPayment) {
    data = {
      ...data,
      transactionId: config?.providerConfigs?.[providerKey]?.transactionId || "",
      [`${providerKey}Token`]: 'aaaaaa',
    }
  }

  // When dLocal requires identity, identityCardNumber is sent for every payment method;
  // otherwise it is sent only for PIX
  if (dLocalIdentity && (providerKey === PaymentProvider.PIX || isDLocalIdentityRequired(config))) {
    data = {
      ...data,
      identityCardNumber: normalizeDLocalIdentity(getDLocalIdentityCountry(config), dLocalIdentity),
    }
  }

  if (config.design?.businessPurchase?.enabled) {
    const canUserModify = config.design.businessPurchase?.canUserModify;
    const businessPurchaseChecked = canUserModify ? !!formData[FORM_ITEMS.BILLING_ACTIVATE.input.name] : true;
    const businessInfo = prepareBillingInfo(formData, config);
    data = {
      ...data,
      businessPurchaseChecked,
      ...(businessInfo && { businessInfo }),
    }
  }
  
  return {
    ...data,
    ...(returnUrl && { returnUrl }),
  }
}

export async function registerPaymentUser(subscriberId: string, config: FormConfig, params: IZotloCheckoutParams) {
  try {
    const registerType = config?.settings?.registerType;
    const existingSubscriberId = config?.general?.subscriberId;
    const canEditSubscriberId =  registerType === 'other' ? true : config?.settings?.allowSubscriberIdEditing;
    const hideSubscriberIdIfAlreadySet = registerType === 'other' ? false : config?.settings?.hideSubscriberIdIfAlreadySet;

    if (existingSubscriberId && hideSubscriberIdIfAlreadySet) return null;
    if (config.general.registerBypass && !canEditSubscriberId) return null;
    if (subscriberId === existingSubscriberId) return null;

    if (registerType === 'phoneNumber') {
      subscriberId = subscriberId.replace(/[^0-9]/g, '');
    }
    const response = await CheckoutAPI.post("/payment/register", { subscriberId });
    if (response?.meta?.errorCode) {
      params.events?.onFail?.({ message: response?.meta?.message, data: response?.meta })
    };
    return response;
  } catch (err:any) {
    params.events?.onFail?.({ message: err?.meta?.message || "Failed to register user", data: err?.meta });
    Logger.captureException(err);
    return err;
  }
}

async function registerPaymentUserIfNecessary(subscriberId: string, config: FormConfig, params: IZotloCheckoutParams) {
  // If package is one time payment or no trial user will be registered once before payment, not everytime with onSubscriberIdEntered function
  if (!config?.packageInfo?.isProviderRefreshNecessary) { 
    const response = await registerPaymentUser(subscriberId, config, params);
    return response; 
  }
}

function handlePaymentErrorMessage(error:any, params: IZotloCheckoutParams, messageFallback?: string, extra?: Record<string, any>) {
  const message = (typeof error === 'string' ? error : error?.meta?.message) || messageFallback;
  params.events?.onFail?.({
    message,
    data: typeof error !== 'string' ? error : {}
  });
  Logger.captureException(
    toCapturableError(error),
    extra ? { captureContext: { extra } } : undefined
  );
}

async function sendPurchaseEvents(payload: { config: FormConfig; result: PaymentDetail }) {
  const { config, result } = payload;
  const {
    transaction_id: transactionId = ' ',
    currency = ' ',
    price = '0.00',
    provider_name: paymentMethod = ''
  } = result?.transaction?.[0] || {};
  const packageData = result?.payment.package || {};
  const app = result.application;
  const priceValue = parseFloat(price || "0");
  const utmInfo = getCookie('utmInfo');
  const utmSource = (utmInfo ?  JSON.parse(utmInfo) : {})?.utm_source || '';
  const contents = [{
    content_id: packageData.packageId,
    content_name: packageData.name,
    price: priceValue,
    quantity: 1
  }];

  const { user_data: fbSiteData, context: tiktokContext } = await getUserDataForIntegration({
    registerType: config.settings.registerType,
    subscriberId: result.client.subscriberId || config.general.subscriberId
  });

  window?.GTM?.push({
    event: 'success',
    successType: 'Payment'
  });

  window?.GA4?.gtag('event', 'success', {
    successType: 'Payment'
  });

  const gtmObj = {
    transaction_id: transactionId,
    value: price,
    currency,
    coupon: ' ',
    subscriber_id: result.client.subscriberId || '',
    items: [
      {
        item_id: packageData.packageId,
        item_name: packageData.name,
        affiliation: utmSource,
        coupon: ' ',
        index: 1,
        item_brand: app.name || ' ',
        item_category: packageData.periodType || ' ',
        price,
        quantity: 1
      }
    ]
  }

  const subscriptionStarted = {
    subscriber_id: gtmObj.subscriber_id,
    transaction_id: gtmObj.transaction_id
  }

  window?.GTM?.push({ event: 'subscription_started', ...subscriptionStarted });
  window?.GA4?.gtag('event', 'subscription_started', subscriptionStarted);
  window?.GTM?.push({ event: 'purchase', payment_method: paymentMethod, ecommerce: gtmObj });
  window?.GA4?.gtag('event', 'purchase', { payment_method: paymentMethod, ...gtmObj, });

  if (window?.GA4?.options.googleAds.isActive) {
    window?.GA4?.gtag('event', 'conversion', {
      send_to: window?.GA4?.getConversionLabel(),
      value: gtmObj.value,
      currency: gtmObj.currency,
      transaction_id: gtmObj.transaction_id
    })
  }

  window?.Facebook?.purchase?.({
    value: priceValue,
    currency,
    userData: fbSiteData,
    otherData: {
      order_id: transactionId,
      packageId: packageData.packageId,
    }
  });

  window?.Tiktok?.identify?.(tiktokContext);
  window?.Tiktok?.purchase?.({
    value: priceValue,
    currency,
    description: app.name || ' ',
    content_id: packageData.packageId,
    orderID: transactionId,
    context: tiktokContext,
    contents
  });

  if (packageData.packageType === PackageType.SUBSCRIPTION) {
    const eventName = packageData.trialPackageType === TrialPackageType.NO ? 'Subscribe' : 'StartTrial';
    const fbObj = {
      value: priceValue,
      currency,
      packageId: packageData.packageId,
      ...fbSiteData
    };

    const ttObj = {
      value: priceValue,
      currency,
      content_type: 'product',
      contents,
      quantity: 1,
      ...tiktokContext
    }

    window?.Facebook?.track(eventName, fbObj);
    window?.Tiktok?.track(eventName, ttObj);
  }
}

/**
 * The session Uuid is the request auth header, so it is only dropped once the
 * flow has no further requests to make.
 */
export function endPaymentSession(payload: {
  config: FormConfig;
  params: IZotloCheckoutParams | IZotloCardParams;
}) {
  const { config, params } = payload;

  deleteSession({
    useCookie: !!params.useCookie,
    key: config.cardUpdate ? COOKIE.CARD_UUID : COOKIE.UUID
  });
}

/**
 * Plain payment detail fetch. Unlike handlePaymentSuccess it fires neither the
 * purchase events nor onSuccess, so the offer flow can refresh the detail
 * without duplicating them.
 */
export async function getPaymentDetail(
  params: IZotloCheckoutParams | IZotloCardParams,
  options: {
    /** false for lookups bound to the session the payment was made in (post payment offers) */
    renewSession?: boolean;
    /** Skips onFail: after a successful payment a failed lookup is not a failed payment */
    silent?: boolean;
  } = {}
) {
  const { renewSession, silent } = options;
  const { result, meta } = await CheckoutAPI.get("/payment/detail", { renewSession });

  if (meta?.errorCode) {
    if (silent) Logger.captureException(toCapturableError({ result, meta }));
    else params.events?.onFail?.({ message: meta?.message, data: meta });
    return null;
  }

  return result as PaymentDetail;
}

export async function handlePaymentSuccess(payload: { config: FormConfig; params: IZotloCheckoutParams | IZotloCardParams; }) {
  try {
    setFormLoading(true);
    const { config, params } = payload;
    let result: PaymentDetail = {} as PaymentDetail;

    if (config.cardUpdate) {
      result = {
        application: {
          links: {
            customerSupportUrl: config.customerSupportUrl || ''
          }
        }
      } as PaymentDetail
    } else {
      const detail = await getPaymentDetail(params);

      if (!detail) return null;

      result = detail;
    }

    await sendPurchaseEvents({ config, result });

    params.events?.onSuccess?.({
      ...result,
      sessionId: getSession({ key: ZOTLO_GLOBAL.cardUpdate ? COOKIE.CARD_UUID : COOKIE.UUID })?.id || '',
      cardUpdate: ZOTLO_GLOBAL.cardUpdate
    });

    // A post payment offer still has a decision to send, so the session has to
    // outlive this function. The offer flow closes it once the user decides.
    if (!getActivePostPaymentOffer({ config, paymentDetail: result })) {
      endPaymentSession({ config, params });
    }

    return result;
  } catch (e) {
    Logger.captureException(e);
    return null;
  } finally {
    setFormLoading(false);
  }
}

/**
 * Sends the checkout. When no response arrives although the page is still live, the
 * payment may have gone through anyway, so the result is looked up before the error is
 * passed on; a recovered payment comes back as a regular COMPLETE response.
 */
async function postCheckout(payload: Record<string, any>, lookup: CheckoutLookup): Promise<ApiResponse> {
  const startedAt = Date.now();
  try {
    return await CheckoutAPI.post("/payment/checkout", payload);
  } catch (error) {
    if (!isCheckoutResultUnknown(error)) throw error;
    const recovered = await recoverCheckoutResult({ lookup, error, startedAt });
    if (recovered) return recovered;
    throw error;
  }
}

async function handleCheckoutResponse(payload: {
  checkoutResponse: Record<string, any>;
  params: IZotloCheckoutParams;
  refreshProviderConfigsFunction: () => Promise<void>;
  actions?: {
    redirectAction?: () => void;
    completeAction?: () => void;
    errorAction?: () => void;
  };
}) {
  const { checkoutResponse, params, actions, refreshProviderConfigsFunction } = payload;
  const { meta } = checkoutResponse || {};
  if (meta?.errorCode) {
    if (actions?.errorAction) actions.errorAction();
    await refreshProviderConfigsFunction();
    return params.events?.onFail?.({ message: meta?.message, data: meta });
  }

  if (meta.httpStatus === 200) {
    if (actions?.completeAction) actions.completeAction();
    handleResponseRedirection({
      response: checkoutResponse,
      params
    });
  }
}

// Why the /payment/init provider config is incomplete, for the error report
function getProviderInitInfo(initMeta?: Record<string, any>) {
  if (initMeta?.errorCode) return ` (init error ${initMeta.errorCode}: ${initMeta.message || ''})`;
  if (initMeta?.message) return ` (init: ${initMeta.message})`;
  return '';
}

// WebKit allows a single active Apple Pay session per page; a second session.begin()
// throws "Page already has an active payment session." (e.g. double-tap in in-app browsers)
let isApplePaySessionActive = false;

async function handleApplePayPayment(payload: {
  formPayload: Record<string, any>;
  providerConfig: ProviderConfigs["applePay"];
  params: IZotloCheckoutParams;
  config: FormConfig;
  subscriberId: string;
  refreshProviderConfigsFunction: () => Promise<void>;
}) {
  const {
    formPayload,
    providerConfig,
    params,
    config,
    subscriberId,
    refreshProviderConfigsFunction
  } = payload;

  if (isApplePaySessionActive) return;

  try {
    const providerKey = PaymentProvider.APPLE_PAY;

    if (!hasValidApplePayConfig(providerConfig)) {
      await refreshProviderConfigsFunction();
      return handlePaymentErrorMessage(
        new Error(`Apple Pay provider config is missing or incomplete${getProviderInitInfo(providerConfig?.initMeta)}`),
        params,
        "Apple Pay payment process failed"
      );
    }

    const paymentRequestPayload = JSON.parse(JSON.stringify(providerConfig?.requestPayload));
    const transactionId = providerConfig?.transactionId;
    const ApplePaySession = (globalThis as any)?.ApplePaySession;

    const session = new ApplePaySession(2, paymentRequestPayload);
    let isSessionCancelled = false;
    // Once authorized the payment may still complete, so closing the sheet is no cancel
    let isPaymentAuthorized = false;
    let isAbortedBySdk = false;

    const endSession = (abort = false) => {
      isApplePaySessionActive = false;
      if (abort) {
        // The abort follows an error that onFail already reported
        isAbortedBySdk = true;
        try { session.abort(); } catch { /* session already closed */ }
      }
    };

    // completePayment throws InvalidAccessError once the sheet is gone (e.g. Apple Pay timed
    // out while /payment/checkout was pending). The checkout result must still be handled,
    // otherwise a successful payment is never redirected and is reported as failed.
    const completePayment = (status: number) => {
      try { session.completePayment(status); } catch { /* session already closed */ }
    };

    session.onvalidatemerchant = async (event: any) => {
      let response;
      const validationStart = Date.now();
      try {
        const sessionUrl = event.validationURL;
        response = await CheckoutAPI.post("/payment/session", { providerKey, sessionUrl, transactionId, returnUrl: params?.returnUrl || '' });
        // User dismissed the sheet while the session request was in flight;
        // the session is dead and completeMerchantValidation would throw
        // InvalidAccessError.
        if (isSessionCancelled) return;
        const { result, meta } = response;
        if (meta?.errorCode) {
          endSession(true);
          return params.events?.onFail?.({ message: meta?.message, data: meta });
        }
        const sessionData = result?.sessionData;
        session.completeMerchantValidation(sessionData);
      } catch (e) {
        if (isSessionCancelled) return;
        endSession(true);
        handlePaymentErrorMessage(e, params, "Apple Pay payment process failed", {
          response,
          validationElapsedMs: Date.now() - validationStart,
        });
      }
    };

    session.oncancel = () => {
      isSessionCancelled = true;
      isApplePaySessionActive = false;
      if (isPaymentAuthorized || isAbortedBySdk) return;
      params.events?.onCancel?.({ providerKey });
    };

    session.onpaymentauthorized = async (event: any) => {
      isPaymentAuthorized = true;
      const applePayToken = JSON.stringify(event.payment?.token || {});
      const payload = {
        ...formPayload,
        transactionId,
        applePayToken,
      };
      try {
        const checkoutResponse = await postCheckout(payload, { providerKey, transactionId, returnUrl: params?.returnUrl });
        await handleCheckoutResponse({
          checkoutResponse,
          params,
          refreshProviderConfigsFunction,
          actions: {
            completeAction: () => {
              completePayment(ApplePaySession.STATUS_SUCCESS);
              isApplePaySessionActive = false;
            },
            errorAction: () => {
              completePayment(ApplePaySession.STATUS_FAILURE);
              endSession(true);
            },
          },
        });
      } catch (e) {
        completePayment(ApplePaySession.STATUS_FAILURE);
        endSession(true);
        handlePaymentErrorMessage(
          e || new Error('Apple Pay checkout error -> onpaymentauthorized'),
          params,
          "Apple Pay payment process failed"
        );
      }
    };

    const registerResponse = await registerPaymentUserIfNecessary(subscriberId, config, params);
    if (registerResponse?.meta?.errorCode) return;

    // Show apple pay modal
    session.begin();
    isApplePaySessionActive = true;
  } catch (error: any) {
    // canMakePayments() can still pass in in-app browsers when the page scripts are injected
    // later, so the session is refused on click instead. Expected there, so give a readable
    // message and report it as a warning.
    if (isApplePayInsecureDocumentError(error)) {
      params.events?.onFail?.({
        message: 'Apple Pay could not be opened in this browser. Please try another payment method.',
        data: {}
      });
      Logger.captureException(error, {
        captureContext: { level: 'warning', tags: { provider: PaymentProvider.APPLE_PAY } }
      });
      return;
    }

    handlePaymentErrorMessage(error, params, "Apple Pay payment process failed");
  }
}

// pay.js allows a single pending loadPaymentData() per PaymentsClient (shared across mounts);
// a second call rejects with "This method can only be called one at a time"
// (e.g. double-tap in in-app browsers, or a re-mount while the payment sheet is still open)
let isGooglePayRequestActive = false;

async function handleGooglePayPayment(payload: {
  formPayload: Record<string, any>;
  providerConfig: ProviderConfigs["googlePay"];
  params: IZotloCheckoutParams;
  config: FormConfig;
  subscriberId: string;
  refreshProviderConfigsFunction: () => Promise<void>;
}) {
  const {
    formPayload,
    providerConfig,
    params,
    config,
    subscriberId,
    refreshProviderConfigsFunction
  } = payload;

  if (isGooglePayRequestActive) return;
  isGooglePayRequestActive = true;
  let isPaymentSheetOpen = false;

  try {
    // The button was rendered with a valid config, but a refresh after a failed payment
    // can leave it incomplete; pay.js would then throw DEVELOPER_ERROR (e.g. missing currencyCode)
    if (!hasValidGooglePayConfig(providerConfig)) {
      await refreshProviderConfigsFunction();
      return handlePaymentErrorMessage(
        new Error(`Google Pay provider config is missing or incomplete${getProviderInitInfo(providerConfig?.initMeta)}`),
        params,
        "Google Pay payment process failed"
      );
    }

    const paymentDataRequest = JSON.parse(JSON.stringify(providerConfig?.paymentDataRequest));

    const registerResponse = await registerPaymentUserIfNecessary(subscriberId, config, params);
    if (registerResponse?.meta?.errorCode) return;

    isPaymentSheetOpen = true;
    const googleClientResponse = await getGooglePayClient()?.loadPaymentData?.(paymentDataRequest);
    isPaymentSheetOpen = false;
    const transactionId = providerConfig?.transactionId;
    const checkoutPayload = {
      ...formPayload,
      transactionId,
      googlePayToken: JSON.stringify(googleClientResponse || '{}'),
    }

    const checkoutResponse = await postCheckout(checkoutPayload, { providerKey: PaymentProvider.GOOGLE_PAY, transactionId, returnUrl: params?.returnUrl });
    await handleCheckoutResponse({
      checkoutResponse,
      params,
      refreshProviderConfigsFunction,
    });
  } catch (error: any) {
    // The user closed the payment sheet (pay.js rejects with { statusCode: "CANCELED" }):
    // not an error, so it is reported as a cancel instead of a fail
    if (error?.toString()?.includes("AbortError") || error?.statusCode === "CANCELED") {
      if (isPaymentSheetOpen) params.events?.onCancel?.({ providerKey: PaymentProvider.GOOGLE_PAY });
      return;
    }

    // pay.js couldn't open its payment sheet popup (e.g. blocked in in-app browsers)
    // and rejects with this plain string. Expected on some browsers, so give a readable message
    // instead of the raw one and report it as a warning.
    const errorMessage = typeof error === 'string' ? error : error?.message;
    if (errorMessage === googlePayPopupError) {
      params.events?.onFail?.({
        message: 'Google Pay could not be opened in this browser. Please try another payment method.',
        data: {}
      });
      Logger.captureException(toCapturableError(errorMessage), {
        captureContext: { level: 'warning', tags: { provider: PaymentProvider.GOOGLE_PAY } }
      });
      return;
    }

    handlePaymentErrorMessage(error, params, "Google Pay payment process failed");
  } finally {
    isGooglePayRequestActive = false;
  }
}

export async function sendPayment(paymentParams: {
  providerKey: PaymentProvider;
  formData: Record<string, any>;
  params: IZotloCheckoutParams;
  config: FormConfig;
  refreshProviderConfigsFunction: () => Promise<void>;
}) {
  const { providerKey, formData, params, config, refreshProviderConfigsFunction } = paymentParams;
  try {
    const isSandboxPayment = !!config?.paymentData?.sandboxPayment;
    const payload: Record<string, any> = preparePayload({ providerKey, formData, params, config });
    const { subscriberId = "" } = formData || {};

    // A credit card payment without a saved card or card number can only come from a
    // misrouted submit (e.g. a wallet button tap), never send it to /payment/checkout
    if (providerKey === PaymentProvider.CREDIT_CARD && !payload.cardId && !payload.creditCardDetails?.cardNumber) {
      Logger.captureException(new Error('Credit card payment blocked: card details are missing'), {
        captureContext: {
          level: 'warning',
          tags: { provider: providerKey },
          extra: {
            theme: config?.design?.theme,
            formFields: Object.keys(formData || {}),
            activeElement: document.activeElement?.nodeName,
          }
        }
      });
      return;
    }

    if (!isSandboxPayment && providerKey === PaymentProvider.APPLE_PAY) return handleApplePayPayment({
      formPayload: payload, 
      providerConfig: config?.providerConfigs?.applePay, 
      params,
      config,
      subscriberId,
      refreshProviderConfigsFunction
    });
    if (!isSandboxPayment && providerKey === PaymentProvider.GOOGLE_PAY) return handleGooglePayPayment({ 
      formPayload: payload, 
      providerConfig: config?.providerConfigs?.googlePay, 
      params,
      config,
      subscriberId,
      refreshProviderConfigsFunction
    });

    const registerResponse = await registerPaymentUserIfNecessary(subscriberId, config, params);
    if (registerResponse?.meta?.errorCode) return;

    // Send payment
    const checkoutResponse = await postCheckout(payload, { providerKey, returnUrl: params?.returnUrl });
    handleCheckoutResponse({ checkoutResponse, params, refreshProviderConfigsFunction });
  } catch (err:any) {
    handlePaymentErrorMessage(err, params);
  }
}
