import { DesignTheme, PaymentCallbackStatus, PaymentProvider, type FormConfig, type IZotloCheckoutParams, type IZotloCheckoutReturn, type PaymentDetail, type ProviderConfigs } from "./types"
import { generateEmptyPage, generateTheme } from "./theme";
import { IMaskInputOnInput, maskInput } from "../utils/inputMask";
import { validateInput, updateValidationMessages, validatorInstance, checkboxValidation, inputValidation, validateForm, detectAndValidateForm } from "../utils/validation";
import { FORM_ITEMS } from "./fields";
import { getCardMask } from "../utils/getCardMask";
import { getCDNUrl } from "../utils/getCDNUrl";
import { createStyle } from "../utils/createStyle";
import { loadFontsOnPage } from "../utils/fonts";
import {
  getCountryByCode,
  getMaskByCode,
  getPhoneMasks,
  parsePhoneMaskAttribute,
  setPhoneRuleCountry,
  preparePaymentMethods,
  setFormLoading,
  clearFormRedirectLock,
  isFormLoading,
  setFormDisabled,
  debounce,
  handleSubscriberIdInputEventListeners,
  activateDisabledSubscriberIdInputs,
  useI18n,
  handlePriceChanges,
  syncInputsOnTabs,
  handleSavedCardsEvents,
  getActiveSavedCardId,
  ZOTLO_GLOBAL,
  shouldSkipBillingFields,
  toggleDLocalIdentityVisibility,
  isDLocalIdentityVisible,
  getDLocalIdentityCountry,
  getUserDataForIntegration,
  sendIntegrationCAPIInfo
} from "../utils";
import { formatDLocalIdentity } from "../utils/dLocalIdentity";
import { ErrorHandler, isSessionError } from "../utils/config";
import { getCheckoutConfig, getPaymentData } from "../utils/config/getCheckoutConfig";
import { getPackageInfo } from "../utils/getPackageInfo";
import { sendPayment, registerPaymentUser } from "../utils/sendPayment";
import { getPaymentCallback, handleUrlQuery, UrlQuery } from "../utils/handleUrlQuery";
import { prepareProviders, renderGooglePayButton } from "../utils/loadProviderSdks";
import { useDiscount } from "../utils/useDiscount";
import { createPaymentSuccessForm, createPostPaymentOffersPage } from "./create";
import { CheckoutAPI } from "../utils/api";
import { Logger } from './logger';
import { getFormValues, loadSelectbox } from "./common";
import { deleteSession, getSession } from "../utils/session";
import { COOKIE } from "../utils/cookie";
import { ErrorCodes } from "../utils/config/types";

async function createZotloCheckout(params: IZotloCheckoutParams): Promise<IZotloCheckoutReturn> {
  // Load Sentry for error tracking
  await Logger.loadSentry();

  let config = { general: {}, settings: {}, design: {}, success: {}, providerConfigs: {} } as FormConfig;
  // Uuid this instance got from /init. Sessions are stored per page, not per instance,
  // so unmount compares against it to avoid dropping another instance's session.
  let sessionId: string | undefined;
  // Guards against duplicate submits (e.g. Enter pressed repeatedly while a payment is in flight)
  let isSubmitting = false;
  // Register request (and the price refresh after it) started by typing the subscriber ID.
  // Resolves to false when the user could not be registered.
  let subscriberRegistration: Promise<boolean> | null = null;
  // Input whose register got no response; the next submit has to try it again
  let unregisteredInput: HTMLInputElement | null = null;

  // Any request made after the session expired (e.g. subscriberId register after the
  // form sat idle) gets a fresh session first instead of failing with 403105. Not on a
  // checkout link page: its session comes from the server with the page, an /init
  // from the SDK is rejected there (404067)
  CheckoutAPI.setSessionRenewer(async () => {
    if (config?.general?.isCheckoutLink) return;
    await reloadSession();
  });
  await reloadSession();

  const maskItems: Record<string, ReturnType<typeof maskInput>> = {};
  const validations: Record<string, ReturnType<typeof validateInput>> = {};
  const selectboxList: Record<string, ReturnType<typeof loadSelectbox>> = {};
  let destroySavedCardsEvents = null as (() => void) | null;
  let destroyBillingFormEvents = null as (() => void) | null;
  let destroyDiscountEvents = { discounted: null, undiscounted: null } as ReturnType<typeof useDiscount>;
  // Applied on the first render only. The discount events are loaded again on every
  // tab switch and price refresh, which must not send the code again.
  let initialDiscountCode = params?.discountCode;

  async function reloadSession() {
    let next = { general: {}, settings: {}, design: {}, success: {}, providerConfigs: {} } as FormConfig;

    if (import.meta.env.VITE_SDK_API_URL) {
      CheckoutAPI.setUseCookie(!!params?.useCookie);
      CheckoutAPI.setBaseUrl(params?.apiUrl);
      next = await getCheckoutConfig({
        token: params.token,
        packageId: params.packageId,
        language: params.language,
        subscriberId: params.subscriberId,
        variantId: params.variantId,
        returnUrl: params.returnUrl,
        style: params.style,
        customParameters: params.customParameters,
        customPriceToken: params.customPriceToken,
        useCookie: !!params?.useCookie,
        showSavedCards: params?.showSavedCards,
        quantitySetting: params?.quantitySetting,
        // A discount code given on init needs the discount field to be applied and shown
        enableDiscountCodeEntry: params?.enableDiscountCodeEntry ?? (params?.discountCode ? true : undefined),
        events: params.events
      });
      sessionId = getSession({ useCookie: !!params?.useCookie })?.id || undefined;
    }

    // Swapped in only once it is loaded: a reload started from the middle of another
    // flow (session renewal before a request) must not leave that flow with an empty config
    config = next;
    if (import.meta.env.VITE_SDK_API_URL) await refreshProviderConfigs();
  }

  async function refreshProviderConfigs() {
    config.providerConfigs = await prepareProviders(config, params?.returnUrl || '') as ProviderConfigs;
  }

  // A payment started on an expired session gets a fresh one first. The form is not
  // re-rendered, so the values the user typed are kept and the payment continues
  // instead of failing with "user not found". Returns false when no session could be
  // opened; the error page (with its Retry button) is shown instead.
  async function ensureSession() {
    if (getSession({ useCookie: !!params?.useCookie })?.id) return true;

    setFormLoading(true);
    try {
      await reloadSession();
    } finally {
      setFormLoading(false);
    }
    if (hasAnyConfig()) return true;

    await refresh();
    return false;
  }

  async function refreshPaymentInitData() {
    const paymentInitData = await getPaymentData();
    config.paymentData = paymentInitData;
    config.packageInfo = getPackageInfo(config);
  }

  function getEventData() {
    const selectedPackage = config.paymentData?.package;
    const packageInfo = getPackageInfo(config, true);

    return {
      content_id: selectedPackage?.packageId,
      content_type: 'product',
      quantity: 1,
      description: config.general.appName,
      value: packageInfo.totalPayableAmount,
      currency: packageInfo.currency,
      contents: [{
        content_id: selectedPackage?.packageId,
        content_name: selectedPackage?.name,
        price: packageInfo.totalPayableAmount,
        quantity: 1
      }]
    };
  }

  // On trial packages the user is registered shortly after typing stops, so a quick submit
  // (Enter, or a click right after typing) could send the payment before the register.
  // Finishes the register first; returns false when the payment must not continue.
  async function completeSubscriberRegistration(
    providerKey: PaymentProvider,
    shownPackageInfo: FormConfig['packageInfo']
  ) {
    const registration: Promise<boolean> | null = onSubscriberIdEntered.flush()
      ?? subscriberRegistration
      ?? (unregisteredInput && startSubscriberRegistration(unregisteredInput));
    if (!registration || !config.packageInfo?.isProviderRefreshNecessary) return true;

    setFormLoading(true);
    try {
      if (!(await registration)) return false;
    } finally {
      setFormLoading(false);
    }

    // The registered user may have used the trial before. The form shows the new price
    // now, the user has to confirm it with another submit.
    const isPriceChanged = shownPackageInfo?.totalPayableAmount !== config.packageInfo?.totalPayableAmount
      || shownPackageInfo?.condition !== config.packageInfo?.condition;
    if (isPriceChanged) return false;

    // Wallet sheets only open directly from a user gesture, which is lost while waiting
    const isWallet = [PaymentProvider.APPLE_PAY, PaymentProvider.GOOGLE_PAY].includes(providerKey);
    return !isWallet || !!config.paymentData?.sandboxPayment;
  }

  async function handleFormSubmit(providerKey: PaymentProvider = PaymentProvider.CREDIT_CARD) {
    // Reset form validations
    for (const validation of Object.values(validations)) {
      validation.validate(true);
    }

    const skipBillingFields = shouldSkipBillingFields(config);
    const validation = validateForm({
      providerKey,
      config,
      validations,
      skipBillingFields
    });

    if (!validation.isValid) return;

    isSubmitting = true;
    try {
      if (import.meta.env.VITE_SDK_API_URL) {
        const shownPackageInfo = config.packageInfo;
        if (!(await ensureSession())) return;
        if (!(await completeSubscriberRegistration(providerKey, shownPackageInfo))) return;

        const result = getFormValues(config);
        const cardId = getActiveSavedCardId({ providerKey, config });
        params.events?.onSubmit?.();

        getUserDataForIntegration({
          registerType: config.settings.registerType,
          subscriberId: result.subscriberId || config.general.subscriberId
        }).then(({ user_data: fbSiteData, context: tiktokContext }) => {
          window?.Facebook?.track('AddToCart', fbSiteData);
          window?.Tiktok?.track('AddToCart', {
            ...getEventData(),
            ...tiktokContext
          });
        }).catch(e => Logger.captureException(e));

        try {
          setFormLoading(true);
          await sendPayment({
            providerKey,
            formData: {
              packageId: params.packageId,
              ...result,
              ...(cardId && { cardId }),
            },
            params,
            config,
            refreshProviderConfigsFunction: refreshProviderConfigs
          });
        } catch (e) {
          Logger.captureException(e);
        } finally {
          setFormLoading(false);
        }
      }
    } finally {
      isSubmitting = false;
    }
  }

  async function handleForm(e: SubmitEvent) {
    e.preventDefault();
  }

  async function onClickSubmitButton(this: HTMLButtonElement, e: PointerEvent | MouseEvent) {
    // Enter key triggers an implicit submit (synthetic click) which pointer-events: none does not block
    if (isSubmitting || isFormLoading()) return;

    const isMouseClick = (e as PointerEvent)?.pointerId !== -1;
    const clickedProvider = this.dataset.provider as PaymentProvider;
    const providerKey = isMouseClick || config.design.theme === DesignTheme.HORIZONTAL
      ? clickedProvider // Provider by click
      : detectAndValidateForm({
          config,
          validations
        }) ?? clickedProvider; // Detect provider where input is focused

    return handleFormSubmit(providerKey);
  }

  function handleAutoFill(e: any) {
    // If the browser/1Password inserts a value, programmatically trigger validation
    if (!e.isTrusted) {
      validations?.[e.target.name]?.validate();
    }
  }

  function hasAnyConfig() {
    return Object.keys(config.settings).length > 0;
  }

  function handleTabView() {
    if (!hasAnyConfig()) {
      const showRetryButton = ZOTLO_GLOBAL.formElement?.querySelector('[data-retry-action]');
      if (!showRetryButton) return;

      async function retryAction() {
        ErrorHandler.response = null;
        setFormLoading(true);
        deleteSession({
          useCookie: !!params.useCookie,
          key: COOKIE.UUID
        });
        await reloadSession();
        await refresh();

        showRetryButton?.removeEventListener('click', retryAction);
      }

      showRetryButton?.addEventListener('click', retryAction);
      return;
    }

    const paymentMethods = preparePaymentMethods(config);

    if (
      config.design.theme === DesignTheme.VERTICAL ||
      paymentMethods.length < 2 && config.design.theme === DesignTheme.HORIZONTAL ||
      paymentMethods.length <= 2 && config.design.theme === DesignTheme.MOBILEAPP
    ) {
      initFormInputs();
      return;
    }

    const tabItems = document.querySelectorAll('.zotlo-checkout button[data-tab]');
    const tabContents = document.querySelectorAll('.zotlo-checkout [data-tab-content]');
    const tabSubscriberIdContent = document.querySelector('.zotlo-checkout [data-tab-content="subscriberId"]');

    function handleTabClick(e: Event) {
      try {
        // currentTarget is always the button; target may be a child element (e.g. the label span)
        const target = e.currentTarget as HTMLElement;
        const tabName = target.getAttribute('data-tab');
        const tabContent =  document.querySelector(`.zotlo-checkout [data-tab-content="${tabName}"]`) as HTMLElement;

        if (!tabContent) return;

        destroyFormInputs();

        for (const item of tabItems) {
          item.setAttribute('data-active', 'false');
        }

        for (const item of tabContents) {
          item.setAttribute('data-tab-active', 'false');
          if (config.design.theme === DesignTheme.HORIZONTAL) {
            item.querySelector('button[data-provider]')?.setAttribute('type', 'button')
          }
        }

        target.setAttribute('data-active', 'true');
        tabContent.setAttribute('data-tab-active', 'true');

        if (config.design.theme === DesignTheme.HORIZONTAL) {
          tabContent.querySelector('button[data-provider]')?.setAttribute('type', 'submit')
        }

        if (tabName !== PaymentProvider.CREDIT_CARD) {
          tabSubscriberIdContent?.setAttribute('data-tab-active', 'true');
        } else {
          tabSubscriberIdContent?.setAttribute('data-tab-active', 'false');
        }
        syncInputsOnTabs(tabName, ['subscriberId', 'discountCode', FORM_ITEMS.DLOCAL_IDENTITY.input.name]);
        initFormInputs();
      } catch (err) {
        Logger.captureException(err);
      }
    }

    for (const item of tabItems) {
      item.addEventListener('click', handleTabClick);
    }

    tabItems.item(0)?.dispatchEvent(new Event('click'));
  }

  async function refresh() {
    try {
      if (!ZOTLO_GLOBAL.containerId) return;

      if (import.meta.env.VITE_CONSOLE) {
        if ((globalThis as any)?.getZotloConfig) {
          config = await (globalThis as any)?.getZotloConfig?.() as FormConfig;
        }
      }

      loadFontsOnPage([config.design.fontFamily]);

      if (hasAnyConfig()) {
        updateValidationMessages(config.general.localization.form.validation.rule);
      }

      // Destroy everything before re-rendering
      destroyFormInputs();

      let form = generateTheme({ config });
      const style = createStyle(config);
      const container = ZOTLO_GLOBAL.container;

      if (import.meta.env.VITE_SDK_API_URL) {
        const { success } = getPaymentCallback({ config });

        if (success && !config?.success?.show && config?.general?.isCheckoutLink) {
          form = `<form id="zotlo-checkout-form" class="zotlo-checkout" style="min-height: 230px">
            <div class="zotlo-checkout__form-loader"></div>
          </form>`;
        } else if (ErrorHandler.response) {
          let title = config?.general?.localization?.empty?.error?.title || 'An error occured';
          let message = ErrorHandler.response?.meta?.message;

          if (ErrorHandler.response?.meta?.errorCode === ErrorCodes.NO_PROVIDER_AVAILABLE) {
            title = '';
            message = '';
          }

          form = generateEmptyPage({
            config,
            title,
            message,
            showRetryButton: isSessionError(ErrorHandler.response)
          });

          ZOTLO_GLOBAL.ready = false;
        }
      }

      if (container) container.innerHTML = `<style>${style}</style>` + form;

      // syncInputsOnTabs reads the subscriber ID from this state, so seed it with the value
      // coming from the init response (e.g. register bypass with a subscriberId query
      // parameter) on every render. Otherwise the first tab activation would sync an empty
      // string over the prefilled input.
      ZOTLO_GLOBAL.data.subscriberId = config.settings.registerType === 'other'
        ? '' : (config.general.subscriberId || '');

      init();

      if (import.meta.env.VITE_CONSOLE) {
        if (config.render === 'after-payment')  {
          createPaymentSuccessForm({
            config,
            paymentDetail: config.paymentDetail as PaymentDetail
          })
        } else if (config.render === 'post-payment-offers') {
          createPostPaymentOffersPage({
            config,
            paymentDetail: config.paymentDetail as PaymentDetail,
            offerIndex: config.previewOfferIndex ?? 0
          })
        }
      }
    } catch (err) {
      Logger.captureException(err);
    }
  }

  async function syncAllPrices() {
    await refreshPaymentInitData();
    await refreshProviderConfigs();
    await handlePriceChanges(config);

    if (config.general.canViewPriceTable) {
      // Refresh discount events
      destroyDiscountEvents.discounted?.();
      destroyDiscountEvents.undiscounted?.();
      loadDiscountEvents();
    }
  }

  function loadDiscountEvents() {
    const initialCode = initialDiscountCode;
    initialDiscountCode = undefined;
    destroyDiscountEvents = useDiscount({ params, config, syncAllPrices, initialCode });
  }

  async function registerSubscriber(subscriberInput: HTMLInputElement): Promise<boolean> {
    unregisteredInput = null;
    if (!import.meta.env.VITE_SDK_API_URL || !config.packageInfo?.isProviderRefreshNecessary) return true;
    const subscriberId = subscriberInput?.value || '';
    const validationRules = subscriberInput?.dataset?.rules || '';
    const isValidSubscriberId = validatorInstance?.validate(subscriberId, validationRules)?.isValid;
    if (!isValidSubscriberId) return false;
    try {
      setFormDisabled();
      const response = await registerPaymentUser(subscriberId, config, params);
      if (response?.meta?.errorCode) {
        activateDisabledSubscriberIdInputs();
        subscriberInput.focus();
        return false;
      }
      // null: already registered. Without a meta it is a request error (e.g. timeout)
      const isRegistered = response === null || !!response?.meta;
      if (!isRegistered) unregisteredInput = subscriberInput;
      await syncAllPrices();
      setFormDisabled(false);
      subscriberInput.focus();
      return isRegistered;
    } catch {
      unregisteredInput = subscriberInput;
      setFormDisabled(false);
      return false;
    }
  }

  function startSubscriberRegistration(subscriberInput: HTMLInputElement) {
    const registration = registerSubscriber(subscriberInput).finally(() => {
      if (subscriberRegistration === registration) subscriberRegistration = null;
    });
    subscriberRegistration = registration;
    return registration;
  }

  const onSubscriberIdEntered = debounce(
    (event: InputEvent) => startSubscriberRegistration(event?.target as HTMLInputElement),
    500
  );

  function handleBillingForm() {
    const formElement = ZOTLO_GLOBAL.formElement;
    const toggleName = FORM_ITEMS.BILLING_ACTIVATE.input.name;
    const tabContents = config.design.theme === DesignTheme.MOBILEAPP
      ? [formElement]
      : formElement?.querySelectorAll('[data-tab-content]');

    const destroyList: (() => void)[] = [];

    function handleOnTab(tabContent: HTMLElement) {
      const checkbox = tabContent?.querySelector(`input[name="${toggleName}"]`);
      const billingForm = tabContent?.querySelector('[data-billing-form]') as HTMLElement;

      function onChangeCheckbox(e: Event) {
        const isChecked = (e.target as HTMLInputElement).checked;
        billingForm?.setAttribute('data-billing-form', isChecked ? 'true' : 'false');
      }

      function destroyEvents() {
        checkbox?.removeEventListener('change', onChangeCheckbox);
      }

      checkbox?.addEventListener('change', onChangeCheckbox);

      return destroyEvents;
    }

    tabContents?.forEach((tabContent) => {
      destroyList.push(handleOnTab(tabContent as HTMLElement));
    });

    function destroy() {
      destroyList?.forEach((destroyFn) => destroyFn());
    }

    return destroy;
  }

  async function onFormInputChange() {
    // Detach before anything async: the request below may wait for a session renewal,
    // and every input changed meanwhile would send the event again
    const wrapper = config.design.theme !== DesignTheme.MOBILEAPP ? '[data-tab-active="true"] ' : '';
    const formElement = ZOTLO_GLOBAL.formElement;
    const formInputs = formElement?.querySelectorAll(wrapper + 'input');

    formInputs?.forEach((input) => {
      input.removeEventListener('change', onFormInputChange);
    });

    const { user_data: fbSiteData, context: tiktokContext } = await getUserDataForIntegration({
      registerType: config.settings.registerType,
      subscriberId: config.general.subscriberId
    });

    // Send events to FB and Tiktok when user starts filling the form
    window?.Facebook?.track('AddPaymentInfo', {
      pageType: 'Payment',
      pageSlug: globalThis?.location?.pathname,
      ...fbSiteData
    });
    window?.Tiktok?.track('AddPaymentInfo', {
      pageType: 'Payment',
      pageSlug: globalThis?.location?.pathname,
      ...tiktokContext
    });

    // Bind AddPaymentInfo event to BE
    CheckoutAPI.post('/payment/eventInfo', {
      eventName: 'AddPaymentInfo',
      payload: {
        pageType: 'Payment',
        pageSlug: globalThis?.location?.pathname,
      }
    });
  }

  async function onCookieConsentGranted(e: any) {
    const queryString = globalThis?.location?.search || "";
    const urlParams = new URLSearchParams(queryString);
    const queryParams = Object.fromEntries(urlParams?.entries());
    const hasConsent = !!e?.detail?.consent;

    if (
      hasConsent &&
      queryParams[UrlQuery.STATUS] === PaymentCallbackStatus.SUCCESS &&
      queryParams?.transactionId
    ) {
      return;
    }

    const { user_data: fbSiteData, context: tiktokContext } = await getUserDataForIntegration({
      registerType: config.settings.registerType,
      subscriberId: config.general.subscriberId
    });

    window?.Facebook?.track('InitiateCheckout', fbSiteData);
    window?.Tiktok?.track('InitiateCheckout', {
      ...getEventData(),
      ...tiktokContext
    });
  }

  function initFormInputs() {
    const wrapper = config.design.theme !== DesignTheme.MOBILEAPP ? '[data-tab-active="true"] ' : '';
    const container = ZOTLO_GLOBAL.container;
    const formElement = ZOTLO_GLOBAL.formElement;
    const formInputs = formElement?.querySelectorAll(wrapper + 'input');
    const maskInputs = formElement?.querySelectorAll(wrapper + 'input[data-mask]');
    const ruleInputs = formElement?.querySelectorAll(wrapper + 'input[data-rules]');
    const selectboxes = container?.querySelectorAll(wrapper + '[data-select]');

    function updatePhoneMask(code: string, input: HTMLInputElement) {
      const country = getCountryByCode(code);

      if (country) {
        input.setAttribute('data-mask', getMaskByCode(country));
        maskItems[input.name].mask.updateOptions({ mask: getPhoneMasks(country) });
        maskItems[input.name].updateValue();

        // Validate the number against the selected country's masks
        const rules = setPhoneRuleCountry(input.getAttribute('data-rules') || '', country.iso);
        input.setAttribute('data-rules', rules);
        validations[input.name]?.updateRule(rules);
      }
    }

    for (const item of selectboxes as NodeListOf<HTMLElement>) {
      const name = item.querySelector('select')?.name || Math.random().toString(36).substring(2, 15);
      selectboxList[name] = loadSelectbox(item, {
        onSelect(value) {
          const input = item.parentElement?.closest('.zotlo-checkout__input')?.querySelector('input[data-mask]') as HTMLInputElement;
          if (input && Object.prototype.hasOwnProperty.call(input.dataset, 'phone')) {
            updatePhoneMask(value, input);
          }
        }
      });
    }

    function formatCardMask(item: HTMLInputElement, options: IMaskInputOnInput) {
      const { value, mask: inputMask, updateValue } = options;
      const currentMask = getCardMask(value.replace(/\s/g, ''));

      // Update current mask by the mask that found
      inputMask.updateOptions({ mask: currentMask.mask.replace(/0/g, '#') });

      // Update input value
      updateValue();

      // Update CVV mask and validation
      const cvvLength = currentMask.name === 'American Express' ? 4 : 3;
      const cvvName = FORM_ITEMS.SECURITY_CODE.input.name;
      maskItems[cvvName].mask.updateOptions({ mask: ''.padEnd(cvvLength, '#') });
      maskItems[cvvName].updateValue();
      validations[cvvName].updateRule(`required|min:${cvvLength}`);

      // Show card image
      const rightSide = item.parentElement?.querySelector('[data-right]');

      if (rightSide) {
        if (!currentMask.icon) {
          rightSide.innerHTML = '';
          return;
        }

        const imgUrl = getCDNUrl('cards/{NAME}.svg').replace(/\{NAME\}/, currentMask.icon)

        if (rightSide.innerHTML) {
          const img = rightSide.querySelector('img');
          if (img && img.src !== imgUrl) {
            img.src = imgUrl;
            img.alt = currentMask.name
          }
        } else {
          rightSide.innerHTML = `<img src="${imgUrl}" alt="${currentMask.name}" class="zotlo-checkout__card-icon" />`
        }
      }
    }

    function applyMaskAndValidation() {
      if (maskInputs) {
        for (const item of maskInputs as NodeListOf<HTMLInputElement>) {
          const maskAttribute = item.getAttribute('data-mask') || '';
          maskItems[item.name] = maskInput(item, {
            // Phone input carries every mask of the selected country
            mask: Object.prototype.hasOwnProperty.call(item.dataset, 'phone')
              ? parsePhoneMaskAttribute(maskAttribute)
              : maskAttribute,
            // Identity number is masked by the country formatter (pattern may switch while typing)
            format: item.name === FORM_ITEMS.DLOCAL_IDENTITY.input.name
              ? (value: string) => formatDLocalIdentity(getDLocalIdentityCountry(config), value)
              : undefined,
            onInput(payload) {
              if (payload.name === FORM_ITEMS.CARD_NUMBER.input.name) {
                formatCardMask(item, payload);
              }
            }
          });

          if (FORM_ITEMS.SUBSCRIBER_ID_PHONE.input.name === item.name) {
            // Update for initial value
            maskItems[item.name].updateValue();
          }
        }
      }

      if (ruleInputs) {
        for (const item of ruleInputs as NodeListOf<HTMLInputElement>) {
          validations[item.name] = validateInput(item, {
            validateOnBlur: true,
            onValidate(result) {
              if (item.type === 'checkbox') {
                checkboxValidation(item, result);
              } else {
                inputValidation(item, result);
              }

              if (!result.isValid) {
                params.events?.onInvalidForm?.({
                  name: item.name,
                  result
                });
              }

              // Set state for subscriber ID and zip code
              if ([
                FORM_ITEMS.SUBSCRIBER_ID_EMAIL.input.name,
                FORM_ITEMS.SUBSCRIBER_ID_PHONE.input.name
              ].includes(item.name)) {
                ZOTLO_GLOBAL.data.subscriberId = item.value;
              }

              // Keep identity number in state so it survives tab switches
              if (item.name === FORM_ITEMS.DLOCAL_IDENTITY.input.name) {
                ZOTLO_GLOBAL.data.dLocalIdentity = item.value;
              }
            }
          });
        }
      }
    }

    applyMaskAndValidation();

    if (import.meta.env.VITE_SDK_API_URL) {
      const { destroy: destroyFn } = handleSavedCardsEvents({ config });
      destroySavedCardsEvents = destroyFn;
      renderGooglePayButton(config);
    }

    const submitButtons = container?.querySelectorAll('button[data-provider]');

    if (submitButtons) {
      for (let i = 0; i < submitButtons?.length; i++) {
        const submit = submitButtons.item(i) as HTMLButtonElement;
        submit.addEventListener('click', onClickSubmitButton, { passive: true });
      }
    }

    destroyBillingFormEvents = handleBillingForm();

    loadDiscountEvents();

    formElement?.addEventListener('submit', handleForm);
    formInputs?.forEach((input) => {
      input.addEventListener('change', handleAutoFill);
      input.addEventListener('change', onFormInputChange, { once: true });
    });
    document.addEventListener('cookieConsent', onCookieConsentGranted, { once: true });
    handleSubscriberIdInputEventListeners('add', onSubscriberIdEntered);

    // Visible for every method when dLocal requires identity; otherwise only for PIX
    const activeTab = container
      ?.querySelector('button[data-tab][data-active="true"]')
      ?.getAttribute('data-tab');

    toggleDLocalIdentityVisibility(isDLocalIdentityVisible({ config, activeTab }));
  }

  function destroyFormInputs() {
    const container = ZOTLO_GLOBAL.container;
    const wrapper = config.design.theme !== DesignTheme.MOBILEAPP ? '[data-tab-active="true"] ' : '';
    const formElement = ZOTLO_GLOBAL.formElement;
    const formInputs = formElement?.querySelectorAll(wrapper + 'input');
    const submitButtons = container?.querySelectorAll('button[data-provider]');

    if (submitButtons) {
      for (let i = 0; i < submitButtons?.length; i++) {
        const submit = submitButtons.item(i) as HTMLButtonElement;
        submit.removeEventListener('click', onClickSubmitButton);
      }
    }

    formElement?.removeEventListener('submit', handleForm);
    handleSubscriberIdInputEventListeners('remove', onSubscriberIdEntered);

    for (const [key, mask] of Object.entries(maskItems)) {
      mask.destroy();
      delete maskItems[key];
    }

    for (const item of Object.values(validations)) {
      item.destroy();
      delete validations[item.name];
    }

    for (const [key, item] of Object.entries(selectboxList)) {
      item?.destroy?.();
      delete selectboxList[key];
    }

    if (formInputs) {
      for (const input of formInputs as NodeListOf<HTMLInputElement>) {
        input.removeEventListener('change', handleAutoFill);
        input.removeEventListener('change', onFormInputChange);
      }
    }

    document.removeEventListener('cookieConsent', onCookieConsentGranted);

    validatorInstance?.clearRules();
    destroySavedCardsEvents?.();
    destroyBillingFormEvents?.();

    destroyDiscountEvents.discounted?.();
    destroyDiscountEvents.undiscounted?.();
  }

  function init() {
    handleTabView();
    const { $t } = useI18n(config.general.localization);

    sendIntegrationCAPIInfo();

    params.events?.onLoad?.({
      ready: ZOTLO_GLOBAL.ready,
      packageId: params.packageId,
      sandbox: !!config?.paymentData?.sandboxPayment,
      countryCode: config.general.countryCode || '',
      integrations: config.integrations,
      backgroundColor: config.design.backgroundColor,
      cookieText: $t('cookiePopup.text', {
        cookiePolicy: `<a
          href="${config.general.zotloUrls?.cookiePolicy || '#'}"
          target="_blank"
        >${$t('cookiePopup.word.cookiePolicy')}</a>`,
      })
    });
  }

  // A bfcache restore after a payment redirect brings the form back locked and, when
  // the return page differs, without the session dropped on pagehide
  async function onPageShow(event: PageTransitionEvent) {
    if (!event.persisted) return;
    clearFormRedirectLock();
    if (getSession({ useCookie: !!params?.useCookie })?.id) return;
    // A checkout link page gets its session from the server, an /init without one fails
    if (config?.general?.isCheckoutLink) return;
    await reloadSession();
    await refresh();
  }

  function unmount() {
    CheckoutAPI.setSessionRenewer(null);
    destroyFormInputs();
    const container = ZOTLO_GLOBAL.container;
    if (container) container.innerHTML = '';
    ZOTLO_GLOBAL.reset();
    window.removeEventListener('pageshow', onPageShow);

    // The backend keeps the package and customParameters of the session's first /init,
    // so a ZotloCheckout() call after unmount must not reuse this session.
    const useCookie = !!params?.useCookie;
    if (sessionId && getSession({ useCookie })?.id === sessionId) {
      deleteSession({ useCookie, key: COOKIE.UUID });
    }
  }

  async function mount(id: string) {
    if (ZOTLO_GLOBAL.containerId) return;

    ZOTLO_GLOBAL.containerId = id;

    // Remounting after unmount (or after the session expired) needs a new session,
    // otherwise payment requests are sent without a Uuid
    if (sessionId && !getSession({ useCookie: !!params?.useCookie })?.id) {
      await reloadSession();
    }

    window.addEventListener('pageshow', onPageShow);
    refresh();

    handleUrlQuery({
      params,
      config,
      reloadSession: async () => {
        await reloadSession();
        await refresh();
      }
    });
  }

  return {
    mount: Logger.wrap(mount),
    refresh: Logger.wrap(refresh),
    unmount: Logger.wrap(unmount)
  }
}

const ZotloCheckout = Logger.wrap(createZotloCheckout);

export { ZotloCheckout }
