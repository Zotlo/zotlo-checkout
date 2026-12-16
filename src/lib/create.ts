import formElement from '../html/form.html?raw'
import inputElement from '../html/input.html?raw'
import checkboxElement from '../html/checkbox.html?raw'
import buttonElement from '../html/button.html?raw'
import tooltipElement from '../html/tooltip.html?raw'
import selectElement from '../html/select.html?raw'
import selectItemElement from '../html/select-item.html?raw'
import paymentSuccessElement from '../html/payment-success.html?raw'
import postPaymentOffersElement from '../html/post-payment-offers.html?raw'
import postPaymentOffersProgressElement from '../html/post-payment-offers-progress.html?raw'
import paymentDetailsElement from '../html/payment-details.html?raw'
import additionalPurchaseDetailsElement from '../html/additional-purchase-details.html?raw'
import paymentHeaderElement from '../html/payment-header.html?raw'
import priceTableElement from '../html/price-table.html?raw'
import modalElement from '../html/modal.html?raw'
import creditCardFieldsElement from '../html/credit-card-fields.html?raw'
import savedCardItemElement from '../html/saved-card-item.html?raw'
import savedCardsFormElement from '../html/saved-cards-form.html?raw'
import footerHTML from '../html/footer.html?raw'
import discountInputElement from '../html/discount-input.html?raw'
import appliedDiscountSection from '../html/discount-applied.html?raw'
import Countries from '../countries.json'
import { generateAttributes, getMaskByCode, setPhoneRuleCountry, getCDNUrl, useI18n, getSubmitButtonContent, prepareFooterInfo, getLegalTextParams, ZOTLO_GLOBAL, getIsDiscountCodeApplied, isDLocalIdentityAvailable, isDLocalIdentityRequired, getDLocalIdentityCountry, calculatePaymentStartDate, MAX_POST_PAYMENT_OFFERS } from "../utils";
import { getDLocalIdentityRule } from '../utils/dLocalIdentity';
import type { PaymentPeriodType, PaymentDateInfo } from '../utils/paymentStartCalculation';
import { getPlanInfoText, getQuantityInfo, getPackageTypeConditions, getPackageTemplateParams } from '../utils/getPackageInfo';
import { template } from "../utils/template";
import { DesignTheme, type FormConfig, type FormSuccess, type PaymentDetail, PaymentProvider, SuccessTheme, SavedCardsGroupName, type SavedCreditCardData, type FormPaymentData, type FooterInfo, PackageCondition, PackageType } from './types'
import { FORM_ITEMS } from './fields'
import { getCardInfoFromCardNumber } from '../utils/getCardMask';
import { getOfferStyleVariables } from '../utils/createStyle';

export function createSelect(payload: {
  name: string;
  attrs?: Record<string, string | number | boolean>;
  selectAttrs?: Record<string, string | number | boolean>;
  showSelectedValue?: boolean;
  options: {
    label: string;
    value: string;
    selected?: boolean;
    disabled?: boolean;
    icon?: string;
  }[]
}) {
  const { options } = payload;
  const attrs = generateAttributes({
    ...(payload.attrs || {})
  });
  const selectAttrs = generateAttributes({
    ...(payload.selectAttrs || {}),
    ...(payload.attrs?.disabled ? { disabled: '' } : {})
  });

  let selectedIndex = -1;
  const items = [];
  let selectOptions = '';

  function prepareItem(option: typeof payload['options'][0], text?: string) {
    const selectOption = `<option value="${option.value}" ${option.selected ? 'selected' : ''} ${option.disabled ? 'disabled' : ''}>${option.label}</option>`

    const item = template(selectItemElement, {
      SELECTED: option.selected ? 'true' : 'false',
      TITLE: option.label,
      VALUE: option.value,
      ICON: option.icon ? `<img src="${option.icon}" role="graphic" />` : '',
      TEXT: text || option.label,
    });

    return {
      item,
      selectOption
    }
  }

  for (let index = 0; index < options.length; index++) {
    const item = options[index];
    if (item.selected) selectedIndex = index;

    const { selectOption: optionItem, item: listItem } = prepareItem(item);

    selectOptions += optionItem
    items.push(listItem);
  }

  const inputWrapperClassName = payload?.attrs?.disabled ? 'disabled' : '';

  return template(selectElement, {
    ATTRIBUTES: attrs,
    CLASS_NAME: inputWrapperClassName,
    TOGGLE: (
      payload.showSelectedValue
        ? prepareItem(options[selectedIndex], options[selectedIndex].value).item
        : items[selectedIndex]
    ),
    NAME: payload.name,
    SELECT_ATTRIBUTES: selectAttrs,
    OPTIONS: selectOptions,
    LIST: items.join('')
  });
}

export function createInput(payload: {
  label: string;
  message?: string;
  hint?: string;
  className?: string;
  attrs?: Record<string, string | number | boolean>;
  defaultCountryCode?: string;
  slot?: {
    left: string;
  },
  input: {
    name: string;
    type?: string;
    value?: string;
    placeholder?: string;
    disabled?: boolean;
  } & Record<string, any>;
}) {

  let select = '';
  let tag = 'label';

  const defaultCountry = Countries.find((item, index) => {
    if (payload.defaultCountryCode) {
      return item.iso === payload.defaultCountryCode;
    }
    return index === 0
  }) ?? Countries[0];

  const inputAttrs = generateAttributes({
    ...(payload.input || {}),
    ...(payload?.input?.disabled ? { disabled: '' } : {}),
    ...(payload?.input?.type === 'phone' ? {
      'data-phone': '',
      'data-mask': getMaskByCode(defaultCountry),
      ...(payload.input['data-rules'] ? {
        'data-rules': setPhoneRuleCountry(payload.input['data-rules'], defaultCountry.iso)
      } : {}),
    } : {}),
  });

  const inputWrapperClassName = payload?.input?.disabled ? 'disabled' : '';

  const inputHint = payload?.hint
    ? `<span class="zotlo-checkout__hint__toggle"><img src="${getCDNUrl('cards/info.svg')}" alt="Info"></span>` + tooltipElement.replace(/\{\{CONTENT\}}/gm, payload.hint)
    : ''

  const typeName = (payload?.input?.type === 'phone' ? 'text' : payload?.input?.type) || 'text';

  if (payload?.input?.type === 'phone') {
    tag = 'div';

    select = createSelect({
      name: payload.input.name+ '_countrySelect',
      showSelectedValue: true,
      attrs: {
        disabled: !!payload?.input?.disabled
      },
      options: Countries.map((item) => ({
        label: item.name,
        value: item.iso,
        selected: defaultCountry?.iso === item.iso,
        icon: getCDNUrl(`flags/${item.iso}.svg`)
      }))
    });
  };

  return template(inputElement, {
    TYPE: typeName,
    CLASS_NAME: payload.className || '',
    ATTRIBUTES: generateAttributes(payload.attrs || {}),
    LABEL: payload.label,
    INPUT_WRAPPER_CLASS_NAME: inputWrapperClassName,
    INPUT_NAME: payload.input.name,
    INPUT_ATTRIBUTES: inputAttrs,
    MESSAGE: payload.message || '',
    HINT: inputHint,
    TAG: tag,
    SLOT_LEFT: payload?.slot?.left || '',
  }).replace(/data-left>/gm, `>${select}`);
}

export function createCheckbox(payload: {
  label: string;
  message?: string;
  className?: string;
  attrs?: Record<string, string | number | boolean>;
  input: { name: string; } & Record<string, any>;
}) {
  const inputAttrs = generateAttributes({
    ...(payload?.input || {}),
    ...(payload?.input?.value ? { value: payload?.input?.value } : {}),
    ...(payload?.input?.disabled ? { disabled: '' } : {}),
    ...(payload?.input?.checked ? { checked: '' } : {}),
  });

  return template(checkboxElement, {
    CLASS_NAME: payload.className || '',
    ATTRIBUTES: generateAttributes(payload.attrs || {}),
    INPUT_ATTRIBUTES: inputAttrs,
    LABEL: payload.label,
    NAME: payload.input?.name,
    MESSAGE: payload.message || ''
  });
}

export function createButton(payload: {
  content: string;
  className?: string;
  attrs?: Record<string, string | number | boolean>;
  wrapperAttrs?: Record<string, string | number | boolean>;
}) {
  return template(buttonElement, {
    CLASS_NAME: payload.className || '',
    WRAPPER_ATTRIBUTES: generateAttributes(payload.wrapperAttrs || {}),
    ATTRIBUTES: generateAttributes(payload.attrs || {}),
    CONTENT: payload.content || '',
  });
}

export function createSavedCardItem(params: { config: FormConfig, card: SavedCreditCardData, groupName?: SavedCardsGroupName }) {
  const { card, config, groupName = SavedCardsGroupName.ON_PAYMENT_FORM } = params;
  const { $t } = useI18n(config.general.localization);
  const { cardNumber, cardIconImg } = getCardInfoFromCardNumber(card.creditCardNumber);
  const savedCardItem = template(savedCardItemElement, {
    RADIO_GROUP_NAME: groupName,
    CARD_ID: card.creditCardId,
    CARD_NUMBER_TEXT: cardNumber,
    CARD_EXPIRY_TEXT: $t('form.cards.expiresIn', { date: card.creditCardExpireDate }),
    CARD_LOGO: cardIconImg,
    EXPIRED_TEXT: $t('form.cards.expired'),
    IS_CARD_EXPIRED: card.creditCardExpired ? 1 : 0,
    RADIO_ATTRIBUTES: card.creditCardExpired ? 'disabled' : '',
  });
  return savedCardItem;
}

export function prepareCreditCardSection(params: { config: FormConfig }) {
  const { config } = params || {};
  const { $t } = useI18n(config.general.localization);

  if (import.meta.env.VITE_CONSOLE) return creditCardFieldsElement;

  const showSavedCards = config.general.showSavedCards;
  if (!showSavedCards) return creditCardFieldsElement;

  const savedCardList = config?.paymentData?.savedCardList || [];
  const isSavedCardAvailable = savedCardList.length > 0;
  if (!isSavedCardAvailable) return creditCardFieldsElement;

  const firstUseableCard = savedCardList.find(card => !card.creditCardExpired);
  if (!firstUseableCard) return creditCardFieldsElement;

  const savedCardItem = createSavedCardItem({ config, card: firstUseableCard });

  return template(savedCardsFormElement, {
    SAVED_CARDS: savedCardItem,
    RADIO_GROUP_NAME: SavedCardsGroupName.ON_PAYMENT_FORM,
    ALL_CARDS_TEXT: $t('form.cards.allCards'),
    USE_NEW_CARD_TEXT: $t('form.cards.useNewCard'),
    CARD_FIELDS: creditCardFieldsElement,
  });
}

export function createCreditCardForm(params: {
  config: FormConfig;
  formType?: 'creditCard' | 'subscriberId' | 'both';
  seperator?: 'top' | 'bottom' | 'both';
  className?: string;
  attrs?: Record<string, string | number | boolean>;
  showPrice: boolean;
}) {
  const { config, seperator, formType = 'both', className, showPrice } = params;
  const businessPurchase = config.design?.businessPurchase;
  const subscriberId = config.settings.registerType === 'other' ? '' : (config.general.subscriberId || '');
  const attrs = generateAttributes({
    ...(params.attrs || {}),
    ...({ 'data-form-type': formType })
  });
  const { $t } = useI18n(config.general.localization);
  const showBillingForm = businessPurchase?.enabled;
  const showBillingFields = showBillingForm && businessPurchase?.canUserModify
    ? businessPurchase?.defaultSelection === 'checked'
    : showBillingForm;

  const canViewPriceTable = config.general.canViewPriceTable;
  const showTotal = !canViewPriceTable;
  const quantityInfo = getQuantityInfo(config);
  const discountSelection = canViewPriceTable ? '' : prepareDiscountSection({ config });
  const isVisiblePriceSection = !config.cardUpdate && showPrice && (canViewPriceTable ? (discountSelection || showTotal || quantityInfo) : true);

  let newForm = template(formElement, {
    FORM_TYPE: formType,
    ATTRIBUTES: attrs,
    CLASS_NAME: className || '',
    SHOW_PRICE: isVisiblePriceSection,
    SHOW_BILLING_FORM: showBillingForm,
    BILLING_ATTRIBUTES: generateAttributes({
      'data-billing-form': showBillingFields ? 'true' : 'false',
    }),
    CREDIT_CARD_SECTION: prepareCreditCardSection({ config }),
    QUANTITY_INFO: quantityInfo,
    COUNTRY_CODE: config.general.countryCode,
    DISCOUNT_SECTION: discountSelection,
    SHOW_TOTAL: showTotal,
  });

  let cardTop = '';
  let cardBottom = '';
  const seperatorText = `<div class="zotlo-checkout__seperator"><span>${$t('common.or')}</span></div>`;
  const registerType = config.settings.registerType === 'other' ? 'email' : config.settings.registerType;
  const isPhoneRegister = registerType === 'phoneNumber';
  const isVerticalTheme = config.design.theme === DesignTheme.VERTICAL;
  const dLocalIdentityRequired = isDLocalIdentityRequired(config);
  const hasDLocalIdentityField = isDLocalIdentityAvailable(config);
  // $t returns the key itself when the translation is missing
  const translateOr = (key: string, fallback: string, params?: Record<string, any>) => {
    const value = $t(key, params);
    return typeof value === 'string' && value && value !== key ? value : fallback;
  };

  for (const [key, inputOptions] of Object.entries(FORM_ITEMS)) {
    if (config.settings.hideSubscriberIdIfAlreadySet) {
      if (key.startsWith('SUBSCRIBER_ID') && subscriberId) {
        newForm = template(newForm, { [key]: '' });
        continue; // Skip if subscriber ID is already set and the field is hidden
      }
    }

    if (
      isPhoneRegister && key === 'SUBSCRIBER_ID_EMAIL' ||
      !isPhoneRegister && key === 'SUBSCRIBER_ID_PHONE' ||
      /^BILLING_/.test(key) && !showBillingForm
    ) {
      newForm = template(newForm, { [key]: '' });
      continue;
    }

    const options = {
      ...inputOptions,
      defaultCountryCode: config.general.countryCode,
      label: $t(`form.${key}.label`),
      input: {
        ...inputOptions.input,
        ...(key.startsWith('SUBSCRIBER_ID') && subscriberId ? {
          value: subscriberId,
          disabled: (!config.settings.allowSubscriberIdEditing && !!subscriberId) || undefined
        } : {}),
        placeholder: $t(`form.${key}.placeholder`),
      }
    }

    let fieldContent = '';

    switch (key) {
      case "BILLING_ACTIVATE": {
        if (showBillingForm && businessPurchase?.canUserModify) {
          fieldContent = createCheckbox({
            ...options,
            input: {
              ...options.input,
              placeholder: '',
              checked: businessPurchase?.defaultSelection === 'checked' || undefined
            }
          });
        }
      }
        break;
      case "SAVE_CARD_CHECKBOX":
        fieldContent = config.general.showSavedCards ? createCheckbox(options) : '';
        break;
      case "DLOCAL_IDENTITY": {
        // Render when dLocal requires identity (applies to all payment methods) or
        // when PIX is an available payment method. When dLocal requires identity
        // the field is always visible; otherwise its visibility is toggled so it
        // shows only while the PIX tab/provider is active.
        if (!hasDLocalIdentityField) break;
        const identityCountry = getDLocalIdentityCountry(config);
        const rule = getDLocalIdentityRule(identityCountry);
        // Countries with rules use their document acronyms (CPF/CNPJ, DNI/CUIT/CUIL);
        // others use the localized generic label.
        const label = rule.label ?? translateOr('form.DLOCAL_IDENTITY.label', FORM_ITEMS.DLOCAL_IDENTITY.label);
        const placeholder = rule.label
          ? translateOr('form.DLOCAL_IDENTITY.placeholder', `${label} number`, { label })
          : label;
        const identityInput = createInput({
          ...options,
          label,
          input: {
            ...options.input,
            placeholder,
            maxlength: rule.maxLength,
            inputmode: rule.inputMode,
            'data-rules': `required|dLocalIdentity:${identityCountry ?? ''}`,
          }
        });
        const styleAttr = dLocalIdentityRequired ? '' : ' style="display:none;"';
        fieldContent = `<div data-dlocal-identity-field${styleAttr}>${identityInput}</div>`;
      }
        break;
      default:
        fieldContent = createInput(options);
        break;
    }

    newForm = template(newForm, {
      [key]: fieldContent
    });
  }

  const buttonContent = getSubmitButtonContent(config);

  const cardSubmit = createButton({
    content: buttonContent,
    className: 'zotlo-checkout__cardSubmit',
    attrs: { type: 'submit', 'data-provider': PaymentProvider.CREDIT_CARD, 'data-card-submit-button': '' },
  });

  if (isVerticalTheme && (seperator === 'top' || seperator === 'both')) {
    cardTop = seperatorText + `<div class="zotlo-checkout__card-title">${$t('form.payWithCreditCard')}</div>`;
  }

  if (isVerticalTheme && (seperator === 'bottom' || seperator === 'both')) {
    cardBottom = seperatorText;
  }

  const totalPrice = config.packageInfo?.totalPayableAmount || '0.00 USD';

  return template(newForm, {
    CARD_TOP: cardTop,
    CARD_BOTTOM: cardBottom,
    CARD_SUBMIT: cardSubmit,
    CDN_URL: getCDNUrl(''),
    TOTAL_LABEL: $t('form.total.label'),
    TOTAL_PRICE: `${totalPrice}`,
  })
}

export function createProviderButton(params: {
  provider: PaymentProvider;
  config: FormConfig;
  tabAvailable?: boolean;
}) {
  const { provider, config, tabAvailable } = params;
  const postfixByProvider: Partial<Record<PaymentProvider, { dark: string; light: string }>> = {
    [PaymentProvider.GOOGLE_PAY]: { dark: '_black', light: '' },
    [PaymentProvider.APPLE_PAY]: { dark: '_black', light: '' },
    [PaymentProvider.PIX]: { dark: '', light: '_white' },
    [PaymentProvider.ALIPAY]: { dark: '_black', light: '_white' },
    [PaymentProvider.XENDIT]: { dark: '_colored', light: '_white' },
  };
  const postfix = (postfixByProvider[provider] ?? { dark: '', light: '' })[config.design.darkMode ? 'dark' : 'light'];
  const buttonsRenderedBySdks = [PaymentProvider.GOOGLE_PAY];

  if (import.meta.env.VITE_SDK_API_URL && buttonsRenderedBySdks.includes(provider)) {
    return `<div id="${provider}-button" class="zotlo-checkout__payment-provider zotlo-checkout__payment-provider-button-wrapper" ${tabAvailable ? `data-tab-content="${provider}" data-tab-active="true"` : ''}></div>`;
  }

  return createButton({
    content: `<img src="${getCDNUrl(`editor/payment-providers/${provider}${postfix}.png`)}" alt="${provider}">`,
    className: 'provider '+provider,
    attrs: { 'data-provider': provider },
    wrapperAttrs: {
      class: 'zotlo-checkout__payment-provider',
      ...(tabAvailable ? { 'data-tab-content': provider, 'data-tab-active': 'true'} : {})
    }
  })
}

export function prepareButtonSuccessLink(params: {
  config: FormConfig;
  paymentDetail: PaymentDetail;
}) {
  const { config, paymentDetail } = params;
  const theme = config.success.theme;
  const os = paymentDetail?.client?.selectedOs || '';

  if (theme === SuccessTheme.APP2WEB) {
    const iosLink = paymentDetail?.application?.links?.deeplinkIos || '';

    switch (os) {
      case 'android':
        return paymentDetail?.application?.links?.deeplinkAndroid || '';
      case 'desktop':
        return paymentDetail?.application?.links?.deeplinkWeb || '';
      case 'ios':
        return iosLink;
      default:
        return iosLink;
    }
  } else {
    if (config.success?.genericButton?.show) {
      return paymentDetail?.application?.links?.genericDownloadUrl || '';
    }

    switch (os) {
      case 'android':
        return paymentDetail?.application?.links?.googlePlayStoreUrl || '';
      case 'ios':
        return paymentDetail?.application?.links?.appStoreUrl || '';
      default:
        return paymentDetail?.application?.links?.genericDownloadUrl || '';
    }
  }
}

/**
 * One detail block per accepted post payment offer, since each one is billed as
 * its own purchase. Returns an empty string when there is nothing extra to show.
 */
export function prepareAdditionalPurchaseDetails(params: {
  config: FormConfig;
  paymentDetail: PaymentDetail;
}) {
  const { config, paymentDetail } = params;
  const { $t } = useI18n(config.general.localization);
  const productName = paymentDetail?.application?.name || '-';
  // Get card_brand_id from main transaction
  const { card_brand_id = '' } = paymentDetail?.transaction?.[0] || {};
  // Only a purchased offer is used and carries a transaction, a declined one is only answered
  const purchases = (paymentDetail?.offers || [])
    .filter((offer) => !!offer?.used && !!offer?.transaction?.[0]?.price);

  return purchases.map((offer, index) => {
    const {
      provider_key_translation: paymentMethod = '-',
      provider_key: paymentProviderKey = '',
      package_id: packageId = '',
      currency = '',
      price = '',
    } = offer.transaction![0];

    const isCreditCardPayment = paymentProviderKey === PaymentProvider.CREDIT_CARD;
    const title = $t('paymentSuccess.paymentDetails.additionalPurchaseTitle');

    return template(additionalPurchaseDetailsElement, {
      // The second and following purchases are numbered
      TITLE: index === 0 ? title : `${title} - ${index + 1}`,
      PRODUCT_TITLE: $t('common.product'),
      PRODUCT_TEXT: productName,
      PLAN_TITLE: $t('common.plan'),
      PLAN_TEXT: `${$t('common.oneTimePayment')} (${packageId || offer.packageId})`,
      PAYMENT_METHOD_TITLE: $t('common.paymentMethod'),
      PAYMENT_METHOD_TEXT: paymentMethod,
      CREDIT_CARD_ICON_IMG: isCreditCardPayment ? getCardInfoFromCardNumber(card_brand_id)?.cardIconImg : '',
      TOTAL_TITLE: $t('common.total'),
      TOTAL_PRICE: `${price} ${currency}`,
    });
  }).join('');
}

function preparePaymentDetailsFooter(params: {
  config: FormConfig;
  paymentDetail: PaymentDetail;
  hasAdditionalPurchases?: boolean;
}) {
  const { config, paymentDetail, hasAdditionalPurchases = false } = params;
  const { $t } = useI18n(config.general.localization);

  const appName = config.general.appName || paymentDetail?.application?.name || '';
  const customerSupportUrl = paymentDetail?.application?.links?.customerSupportUrl || '';
  const zotloSupportUrl = "mailto:support@zotlo.com";
  const zotloAccountUrl = "https://account.zotlo.com" + (paymentDetail?.zcSource ? `/account?zc_source=${paymentDetail.zcSource}` : '');

  const templateParams = {
    CUSTOMER_SUPPORT_LINK: `<a href="${customerSupportUrl}" target="_blank">${appName} ${$t('common.support')}</a>`,
    ACCOUNT_LINK: `<a href="${zotloAccountUrl}" target="_blank">${$t('common.here')}</a>`,
    ZOTLO_SUPPORT_LINK: `<a href="${zotloSupportUrl}" target="_blank" rel="noopener noreferrer">${$t('footer.legals.zotlosSupportTeam')}</a>`,
  };

  if (config?.cardUpdate) {
    return template($t('paymentSuccess.paymentDetails.footerCard'), templateParams);
  } else {
    const supportInfo = template($t('paymentSuccess.paymentDetails.footerSupportInfo'), templateParams);
    const purchaseInfoKey = hasAdditionalPurchases ? 'footerPurchasesInfo' : 'footerPurchaseInfo';
    const purchaseInfo = template($t(`paymentSuccess.paymentDetails.${purchaseInfoKey}`), templateParams);
    const manageInfo = template($t('paymentSuccess.paymentDetails.footerManageInfo'), templateParams);

    return `<div>${supportInfo}</div><div>${purchaseInfo} ${manageInfo}</div>`;
  } 
};

export function preparePaymentDetailsSection(params: {
  config: FormConfig;
  paymentDetail: PaymentDetail;
}) {
  const { config, paymentDetail } = params;
  if (!paymentDetail) return '';

  const { $t } = useI18n(config.general.localization);
  const productName = paymentDetail?.application?.name || '-';
  const {
    purchase_date:purchaseDate = '-',
    expire_date:expireDate = '-',
    provider_key_translation:paymentMethod = '-',
    provider_key: paymentProviderKey = '',
    currency = '',
    price = '',
    quantity = 1,
    card_brand_id = '',
    status = '',
  } = paymentDetail?.transaction?.[0] || {};
  const isPanelEditMode = import.meta.env.VITE_CONSOLE;
  const planInfoText = isPanelEditMode ? '-' : getPlanInfoText(config);
  const isOneTimePayment = config.packageInfo?.condition === PackageCondition.ONETIME_PAYMENT;

  const quantityInfo = quantity > 1 ? template($t('form.quantity.includesNumberUnits'), { QUANTITY: quantity }) : '';
  const totalPrice = price ? `${price} ${currency}` : '-';
  const isCreditCardPayment = paymentProviderKey === PaymentProvider.CREDIT_CARD;
  const creditCardIconImg = isCreditCardPayment ? getCardInfoFromCardNumber(card_brand_id)?.cardIconImg : '';
  const { discountText, oldPrice } = getDiscountInfo({
    config,
    discountObject: paymentDetail?.discount,
    isTrialTransaction: status === 'trial'
  });

  const footerInfo = prepareFooterInfo({ config });
  const footerCommon = createFooter({
    ...footerInfo,
    SHOW_FOOTER_DESC: false,
    PAYMENT_AGGREGATOR: '',
    ZOTLO_ADDRESS_TEXT: '',
  }) || '';

  const additionalPurchaseDetails = prepareAdditionalPurchaseDetails({ config, paymentDetail });
  const paymentDetailsFooter = preparePaymentDetailsFooter({ config, paymentDetail, hasAdditionalPurchases: !!additionalPurchaseDetails });

  // The purchased package decides the title, the config only covers a detail without it
  const purchasedPackageType = paymentDetail?.payment?.package?.packageType || config.paymentData?.package?.packageType;
  const isSubscription = !config.cardUpdate && purchasedPackageType === PackageType.SUBSCRIPTION;

  return template(paymentDetailsElement, {
    FORM_TYPE: config.cardUpdate ? 'CARD' : 'CHECKOUT',
    TITLE: isSubscription
      ? $t('paymentSuccess.paymentDetails.subscriptionTitle')
      : $t('paymentSuccess.paymentDetails.title'),
    PRODUCT_TITLE: $t('common.product'),
    PRODUCT_TEXT: productName,
    DATE_TITLE: isOneTimePayment ? $t('common.paidOn') : $t('common.expiresOn'),
    DATE_TEXT: isOneTimePayment ? purchaseDate : expireDate,
    PAYMENT_METHOD_TITLE: $t('common.paymentMethod'),
    PAYMENT_METHOD_TEXT: paymentMethod,
    CREDIT_CARD_ICON_IMG: creditCardIconImg,
    PLAN_TITLE: $t('common.plan'),
    PLAN_TEXT: planInfoText,
    DISCOUNT_TITLE: $t('common.discount'),
    DISCOUNT_TEXT: discountText,
    DISCOUNT_OLD_PRICE: oldPrice,
    ADDITIONAL_PURCHASE_DETAILS: additionalPurchaseDetails,
    TOTAL_TITLE: $t('common.total'),
    TOTAL_PRICE: totalPrice,
    QUANTITY_INFO: quantityInfo,
    FOOTER: paymentDetailsFooter,
    FOOTER_COMMON: footerCommon,
  });
}

/**
 * Replaces the checkout body with a post payment screen, keeping the header.
 * A previously mounted screen (offers -> success) is removed rather than hidden,
 * so its event listeners cannot fire after the transition.
 */
export function mountCheckoutScreen(htmlText: string, name: 'offers' | 'success') {
  const container = ZOTLO_GLOBAL.container;
  const form = container?.querySelector('.zotlo-checkout') as HTMLElement | null;

  if (!container || !form) return null;

  for (const screen of form.querySelectorAll(':scope > [data-screen]')) {
    screen.remove();
  }

  const itemsExceptHeader = form.querySelectorAll(':scope > div:not(.zotlo-checkout__header)');
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, 'text/html');
  const node = doc.body.firstElementChild as HTMLElement | null;

  if (!node) return null;

  for (const item of itemsExceptHeader) {
    (item as HTMLDivElement).style.display = 'none';
  }

  node.setAttribute('data-screen', name);
  form.appendChild(node);

  // Remove close button
  form.querySelector('[data-close]')?.remove();

  return node;
}

export function createPaymentSuccessForm(params: {
  config: FormConfig;
  paymentDetail: PaymentDetail;
}) {
  if (!params.config?.success?.show) return false;

  const { config, paymentDetail } = params;
  const MAX_WAIT_TIME = 50; // Maximum wait time in seconds
  const MIN_WAIT_TIME = 5; // Minimum wait time in seconds
  const WAIT_TIME = config.success.waitTime; // in seconds
  const delay = WAIT_TIME > MAX_WAIT_TIME ? MAX_WAIT_TIME : (WAIT_TIME < MIN_WAIT_TIME ? MIN_WAIT_TIME : WAIT_TIME);
  const successTheme = config.success.theme;
  const { $t } = useI18n(config.general.localization);
  const buttonText = successTheme === SuccessTheme.APP2WEB
    ? (config?.success?.button?.text || 0)
    : (config.success?.genericButton?.text || 0);
  const redirectUrl = prepareButtonSuccessLink({ config, paymentDetail }) || '';
  const canAutoRedirect = successTheme === SuccessTheme.APP2WEB && !!redirectUrl && config.success.autoRedirect;
  const storeUrls = {
    apple: paymentDetail?.application?.links?.appStoreUrl,
    google: paymentDetail?.application?.links?.googlePlayStoreUrl,
    amazon: paymentDetail?.application?.links?.amazonStoreUrl,
    microsoft: paymentDetail?.application?.links?.microsoftStoreUrl,
    huawei: paymentDetail?.application?.links?.huaweiAppGalleryUrl,
  }

  const storeButtons = successTheme === SuccessTheme.WEB2APP
    ? Object.entries(storeUrls)
      .map(([store, link]) => {
        const canVisible = !!config?.success?.storeButtons?.[store as keyof FormSuccess['storeButtons']] && !!link;
        if (!canVisible) return '';
        const img = getCDNUrl(`editor/store-badges/${store}${config.design.darkMode ? '' : '_dark' }.png`);
        return `<a href="${link}" target="_blank" class="zotlo-checkout__store-button ${store}"><img src="${img}" alt="Store - ${store}"></a>`;
      }).join('')
    : '';

  const paymentDetailsSection = preparePaymentDetailsSection({ config, paymentDetail });

  const payload = {
    THEME: successTheme,
    TITLE: $t('paymentSuccess.title'),
    BUTTON_TEXT: typeof buttonText === 'number'
      ? $t(`paymentSuccess.button.${successTheme}.${buttonText}`)
      : buttonText,
    BUTTON_LINK: redirectUrl || '#',
    TIMER_TEXT: $t('paymentSuccess.timer', { second: delay }),
    AUTO_REDIRECT: canAutoRedirect,
    STORE_BUTTONS: storeButtons,
    WEB2APP_DESC: $t('paymentSuccess.desc2'),
    SHOW_BUTTON: successTheme === SuccessTheme.APP2WEB || (successTheme === SuccessTheme.WEB2APP && config.success?.genericButton?.show),
    PAYMENT_DETAILS: paymentDetailsSection,
  }

  if (config.cardUpdate) {
    payload.TITLE = $t('paymentSuccess.titleCard');
    payload.THEME = 'web2app';
    payload.WEB2APP_DESC = $t('paymentSuccess.descCard');
    payload.BUTTON_TEXT = $t('paymentSuccess.button.backToDashboard');
    payload.BUTTON_LINK = config.success.genericButton?.url || '#';
  }

  const htmlText = template(paymentSuccessElement, payload);

  function startTimer(screen: HTMLElement, timeInSeconds: number) {
    let seconds = timeInSeconds;
    const timer = setInterval(() => {
      seconds--;
      const successMessage = screen.querySelector('[data-timer]') as HTMLDivElement;
      if (successMessage) {
        successMessage.innerHTML = $t('paymentSuccess.timer', { second: seconds })
      }
      if (seconds <= 0) {
        clearInterval(timer);
        window.location.href = redirectUrl; // Redirect to the game or desired URL
      }
    }, 1000);
  }

  const screen = mountCheckoutScreen(htmlText, 'success');

  if (!screen) return false;

  if (canAutoRedirect) {
    if (import.meta.env.VITE_SDK_API_URL) {
      startTimer(screen, delay);
    }
  }

  return true;
}

export function createPostPaymentOffersPage(params: {
  config: FormConfig;
  paymentDetail: PaymentDetail;
  /** Position of the displayed offer, each one has its own settings */
  offerIndex?: number;
}) {
  const { config, paymentDetail, offerIndex = 0 } = params;
  const offers = config?.postPaymentOffers;
  /** Offer settings and payment detail offers are paired by position */
  const offerSettings = offers?.offersSettings?.[offerIndex];

  if (!offers?.show || !offerSettings) return false;

  const isPanelEditMode = import.meta.env.VITE_CONSOLE;

  /** Price of the offered package, served within the payment detail */
  const offerDetail = paymentDetail?.offers?.[offerIndex];

  // Outside the editor an absent offer would render every price as "0.00",
  // while the console preview renders whatever its mocked payment detail holds
  if (!offerDetail && !isPanelEditMode) return false;

  const { $t } = useI18n(config.general.localization);
  const language = config.general.language || 'en';

  const offerPrice = Number(offerDetail?.selectedPrice?.price ?? offerDetail?.price) || 0;
  const currency = offerDetail?.selectedPrice?.currency || offerDetail?.priceCurrency || config.general.currency || 'USD';
  /** The reference price is the offer price raised by the configured percent */
  const referencePercent = Number(offerSettings.description?.referencePrice?.percent) || 0;

  function formatPrice(amount: number) {
    return `${amount.toFixed(2)} ${currency}`;
  }

  const price = formatPrice(offerPrice);
  const refPrice = formatPrice(offerPrice * (1 + referencePercent / 100));

  const textParams = {
    PRICE: price,
    /** Wrapped with a span so its text style can be configured on its own */
    REF_PRICE: `<span class="zotlo-checkout__offer__refPrice">${refPrice}</span>`,
  }

  function getLocalizedText(field?: { text?: Record<string, string> }) {
    return field?.text?.[language] || field?.text?.en || '';
  }

  function getButtonText(key: 'acceptButton' | 'declineButton') {
    const value = offerSettings?.[key]?.text;
    // if custom text entered
    if (typeof value === 'string' && !!value) return template(value, textParams);

    const index = Number(value) || 0;
    return template($t(`postPaymentOffers.${key}.textOptions.${index}`), textParams);
  }

  const title = getLocalizedText(offerSettings.title);
  const subtitle = getLocalizedText(offerSettings.subtitle);
  const imageUrl = offerSettings.offerImage?.url || '';
  const priceText = template($t('postPaymentOffers.priceText.oneTimeOffer'), textParams);
  const descriptionText = template(getLocalizedText(offerSettings.description), textParams);
  const acceptText = getButtonText('acceptButton');

  /**
   * This screen hides the form footer, so the legal text has to travel with the
   * offer. Same legal params as the checkout footer, plus the button the user is
   * about to press and the amount it charges.
   */
  const offerFooter = createFooter({
    SHOW_FOOTER_DESC: false,
    PRICE_INFO: '',
    FOOTER_DESC: '',
    DISCLAIMER: `<div>${$t('footer.upsell.disclaimerText', {
      ...getLegalTextParams(config),
      buttonText: acceptText,
      price,
    })}</div>`,
    AGREEMENT_TEXT: '',
    MOR_INFO: '',
    CHARGE_STATEMENT: '',
    PAYMENT_AGGREGATOR: '',
    ZOTLO_ADDRESS_TEXT: '',
  });

  const settingsCount = offers.offersSettings?.length || 0;
  const detailOffersCount = paymentDetail?.offers?.length || 0;
  /**
   * Offers the user goes through: each needs both its settings and its detail.
   * The console preview mocks the detail, so it counts the settings alone.
   */
  const offerCount = Math.min(
    isPanelEditMode ? settingsCount : Math.min(settingsCount, detailOffersCount),
    MAX_POST_PAYMENT_OFFERS
  ) || 1;

  /** Shown only on this page, so the special offers step is always the current one */
  const progressSteps = template(postPaymentOffersProgressElement, {
    PAYMENT_TEXT: $t('postPaymentOffers.progressSteps.payment'),
    SPECIAL_OFFER_TEXT: $t('postPaymentOffers.progressSteps.specialOffer', {
      count: offerCount
    }),
    COMPLETE_TEXT: $t('postPaymentOffers.progressSteps.complete'),
  });

  const htmlText = template(postPaymentOffersElement, {
    PROGRESS_STEPS: progressSteps,
    INFO_TEXT: $t('postPaymentOffers.successfullMessageInfo'),
    SHOW_TITLE: !!offerSettings.title?.show && !!title?.trim(),
    TITLE: title,
    SHOW_SUBTITLE: !!offerSettings.subtitle?.show && !!subtitle?.trim(),
    SUBTITLE: subtitle,
    SHOW_IMAGE: !!offerSettings.offerImage?.show && !!imageUrl,
    IMAGE_URL: imageUrl,
    SHOW_DESCRIPTION: !!offerSettings.description?.show && !!descriptionText?.trim(),
    ACCEPT_TEXT: acceptText,
    DECLINE_TEXT: getButtonText('declineButton'),
    PRICE_TEXT: priceText,
    DESCRIPTION_TEXT: descriptionText,
    FOOTER: offerFooter,
  });

  const screen = mountCheckoutScreen(htmlText, 'offers');

  if (!screen) return false;

  // The checkout root style is built before the payment, when the displayed offer
  // is not known yet, so the offer's own variables are scoped to its element
  for (const [name, value] of Object.entries(getOfferStyleVariables(config, offerIndex))) {
    screen.style.setProperty(name, value);
  }

  return true;
}

export function createAllCardsModal(params: {
  config: FormConfig;
}) {
  const { config } = params;
  const { $t } = useI18n(config.general.localization);
  const zotloAccountUrl = "https://account.zotlo.com/account";
  const savedCardList = config?.paymentData?.savedCardList || [];
  let savedCardsHtml = '';
  savedCardList.forEach(card => {
    const savedCardItem = createSavedCardItem({ config, card, groupName: SavedCardsGroupName.ON_ALL_CARDS_MODAL });
    savedCardsHtml += savedCardItem;
  });

  const titleIcon = `<svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M18.3747 16.9167C17.8914 16.9167 17.4997 17.3085 17.4997 17.7917C17.4997 18.275 17.8914 18.6667 18.3747 18.6667H21.2913C21.7746 18.6667 22.1663 18.275 22.1663 17.7917C22.1663 17.3085 21.7746 16.9167 21.2913 16.9167H18.3747ZM2.33301 9.62504C2.33301 7.53096 4.03059 5.83337 6.12467 5.83337H21.8747C23.9688 5.83337 25.6663 7.53096 25.6663 9.62504V18.375C25.6663 20.4691 23.9688 22.1667 21.8747 22.1667H6.12467C4.03059 22.1667 2.33301 20.4691 2.33301 18.375V9.62504ZM23.9163 11.0834V9.62504C23.9163 8.49746 23.0023 7.58337 21.8747 7.58337H6.12467C4.99709 7.58337 4.08301 8.49746 4.08301 9.62504V11.0834H23.9163ZM4.08301 12.8334V18.375C4.08301 19.5026 4.99709 20.4167 6.12467 20.4167H21.8747C23.0023 20.4167 23.9163 19.5026 23.9163 18.375V12.8334H4.08301Z" fill="currentColor"/>
  </svg>`;

  const footerContent = `
    <div class="zotlo-checkout__modal--all-cards-footer-holder">
      <a href="${zotloAccountUrl}" target="_blank">${$t('form.cards.manageCreditCards')}</a>
      <div class="zotlo-checkout__button-container">
        <button class="zotlo-checkout__button zotlo-checkout__button--secondary" data-all-cards-cancel-button>${$t('common.cancel')}</button>
        <button class="zotlo-checkout__button" data-all-cards-select-button>${$t('common.continue')}</button>
      </div>
    </div>
  `;

  return template(modalElement, {
    MODAL_NAME: 'all-cards',
    TITLE_ICON: titleIcon,
    TITLE: $t('form.cards.myCards'),
    BODY_CONTENT: savedCardsHtml,
    SHOW_CLOSE_BUTTON: false,
    FOOTER_CONTENT: footerContent,
  })
}

export function createPaymentHeader(params: {
  config: FormConfig;
}) {
  if (params.config.cardUpdate) return '';

  const { config } = params;
  const { $t } = useI18n(config.general.localization);
  const showHeader = Object.prototype.hasOwnProperty.call(config.design, 'header') ? !!config.design.header?.show : true;
  const closeButtonUrl = config.design.header?.close?.url;

  return template(paymentHeaderElement, {
    LOGO: config.general.appLogo || '',
    APP_NAME: config.general.appName || '',
    SHOW_HEADER: showHeader && (!!config.general.appName || !!config.general.appLogo),
    SHOW_CLOSE_BUTTON: !!config.design.header?.close?.show && !!closeButtonUrl,
    CLOSE_BUTTON_URL: closeButtonUrl,
    CLOSE_BUTTON_TEXT: $t('common.close'),
  })
}

export function createFooter(footerInfo: FooterInfo) {
  return template(footerHTML, {
    SHOW_FOOTER_DESC: !!footerInfo.SHOW_FOOTER_DESC,
    ...(footerInfo || {})
  })
}

export function createPriceTable(params: {
  config: FormConfig;
}) {
  const { config } = params;
  const paramList = getPackageTemplateParams(params.config);
  const { $t } = useI18n(config.general.localization);
  const lang = config.general.language || 'en';
  const hasProductConfig = Object.prototype.hasOwnProperty.call(config.design, 'product');
  const showAdditonalText = hasProductConfig && Object.prototype.hasOwnProperty.call(config.design.product, 'additionalText') ? !!config.design?.product?.additionalText?.show : true;
  const additionalPrice = `0.00 ${config.general.currency}`;
  const additionalText = showAdditonalText && config.design.theme === 'mobileapp'
    ? (
      config.general.additionalText ||
      config.design?.product?.additionalText?.text?.[lang] || ''
    )
    : '';

  const descriptionText = config.design?.priceCard?.descriptionText?.show
    ? config.design?.priceCard?.descriptionText?.text?.[lang]?.trim() || ''
    : '';

  const isTrialUsed = config?.paymentData?.subscriberStatuses?.isTrialUseBefore || false;
  const { recurringBillingStartDate, paymentStartDate } = calculatePaymentStartDate({
    trialPeriod: isTrialUsed ? 0 : (config.packageInfo?.trialPeriod || 0),
    trialPeriodType: (config.packageInfo?.trialPeriodType || 'month') as PaymentPeriodType,
    period: config.packageInfo?.period || 0,
    periodType: (config.packageInfo?.periodType || 'month') as PaymentPeriodType,
    discountedRecurringBillingPeriod: Number(config.paymentData?.discount?.recurringBillingPeriod) || 0,
  });

  // Format dates in the form's language (e.g. "10 Haz", "Jun 10").
  const locale = (lang || 'en').replace('_', '-');
  const formatStartDate = (info: PaymentDateInfo | null) => {
    if (!info) return '';
    try {
      return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(info.date);
    } catch {
      return new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' }).format(info.date);
    }
  };

  const paymentData = config.paymentData;
  const period = config.packageInfo?.period;
  const periodType = config.packageInfo?.periodType;
  const trialPeriod = config.packageInfo?.trialPeriod;
  const trialPeriodType = config.packageInfo?.trialPeriodType;
  const recurringPeriod = parseFloat(paymentData?.discount?.recurringBillingPeriod || '0');
  const hasTrialPeriod = !!trialPeriod && !isTrialUsed;
  const isSubscription = paymentData?.package?.packageType === PackageType.SUBSCRIPTION;
  const hasNonRecurringDiscount = !paymentData?.discount?.recurringStatus && !!paymentData?.discount?.discountPrice;
  const isMultiPeriod = (period || 0) > 1;

  const subscriptionPeriodLabel = $t(`subscription.${periodType}`, { count: period });
  let discountedRecurringBillingPeriodLabel = '';
  let labelEveryPeriod = subscriptionPeriodLabel;

  if (hasTrialPeriod) {
    labelEveryPeriod = $t('priceTable.thenEveryPeriods', {
      period: isMultiPeriod ? paramList.PERIOD : $t(`priceTable.periods.${periodType}`)
    });
  } else if (!isSubscription) {
    labelEveryPeriod = $t('common.totalDue');
  } else if (hasNonRecurringDiscount && recurringPeriod > 0) {
    labelEveryPeriod = isMultiPeriod
      ? $t('priceTable.thenEveryPeriods', { period: paramList.PERIOD })
      : $t('priceTable.thenPeriod', { period: subscriptionPeriodLabel });
  }

  if (recurringPeriod !== 0) {
    discountedRecurringBillingPeriodLabel = $t('priceTable.billingCount', {
      PERIOD: $t(`common.periodBase.${periodType}`, { count: (period || 0) * recurringPeriod })
    });
  }

  // Inline renewal details: billing cycle and final pricing rows are hidden and
  // summarized as a single sentence prepended to the footer text instead.
  // Trial-less packages ignore the flag: hiding the pricing rows would leave
  // the card without any visible price row.
  const showInlineRenewalDetails = isSubscription && hasTrialPeriod && !!config.design?.priceCard?.textStyle?.inlineRenewalDetails;
  let inlineRenewalText = '';

  if (showInlineRenewalDetails) {
    // Periods, prices and dates are emphasized; connector words stay regular.
    const bold = (text?: string | number) => `<strong>${text ?? ''}</strong>`;

    // Discounted amounts use dedicated sentence keys ("... {price} instead of
    // {originalPrice} ...") so each language can place "instead of" naturally.
    const isPriceDiscounted = !!paramList.PURE_PRICE && paramList.PURE_PRICE !== paramList.PRICE;

    // "every {period}" naming: "month" for a single period, "2 months" for multi.
    const inlinePeriodLabel = isMultiPeriod
      ? $t(`common.periodBase.${periodType}`, { count: period })
      : $t(`common.periodNaming.${periodType}`);

    const segments: string[] = [];

    if (recurringPeriod !== 0) {
      // "First {period} period at {price} [instead of {originalPrice}] starting on {date}"
      segments.push($t(`priceTable.inlineRenewal.${isPriceDiscounted ? 'firstCycleDiscounted' : 'firstCycle'}`, {
        period: bold($t(`common.periodBase.${periodType}`, { count: (period || 0) * recurringPeriod })),
        price: bold(paramList.PRICE),
        originalPrice: bold(paramList.PURE_PRICE),
        date: bold(formatStartDate(recurringBillingStartDate)),
      }));
    }

    // After discounted cycles the price returns to the original amount; otherwise
    // a recurring discount keeps applying to every renewal.
    const isThenPriceDiscounted = recurringPeriod === 0 && !!paramList.DISCOUNTED_PRICE && isPriceDiscounted;

    // "Then {price} [instead of {originalPrice}] every {period} starting on {date}"
    segments.push($t(`priceTable.inlineRenewal.${isThenPriceDiscounted ? 'thenDiscounted' : 'then'}`, {
      price: recurringPeriod !== 0 ? bold(paramList.PURE_PRICE) : bold(paramList.PRICE),
      originalPrice: bold(paramList.PURE_PRICE),
      period: bold(inlinePeriodLabel),
      date: bold(formatStartDate(paymentStartDate)),
    }));

    // "Includes {QUANTITY} units"
    const inlineQuantityInfo = getQuantityInfo(config, true);
    if (inlineQuantityInfo) segments.push(inlineQuantityInfo);

    inlineRenewalText = segments.join('. ');
  }

  return template(priceTableElement, {
    ...paramList,
    HAS_TRIAL_PERIOD: hasTrialPeriod,
    QUANTITY_INFO: getQuantityInfo(config, true),
    PACKAGE_TYPE: config.paymentData?.package?.packageType,
    LABEL_TRIAL: $t('priceTable.trial', {
      count: trialPeriod === 1 && trialPeriodType === 'week'
        ? paramList.TRIAL_PERIOD_NAMING_WEEKLY
        : paramList.TRIAL_PERIOD
    }),
    LABEL_BILLING_COUNT: discountedRecurringBillingPeriodLabel,
    LABEL_EVERY_PERIOD: labelEveryPeriod,
    LABEL_FOOTER_TEXT: $t('priceTable.footerText', {
      link: `<a href="https://account.zotlo.com" target="_blank">account.zotlo.com</a>`
    }),
    LABEL_STARTS_ON_CYCLE: $t('priceTable.startingOn', { date: formatStartDate(recurringBillingStartDate) }),
    LABEL_STARTS_ON_PERIOD: $t('priceTable.startingOn', { date: formatStartDate(paymentStartDate) }),
    INLINE_RENEWAL_DETAILS: showInlineRenewalDetails,
    INLINE_RENEWAL_TEXT: inlineRenewalText,
    DESCRIPTION_TEXT: descriptionText,
    ADDITIONAL_TEXT: additionalText,
    ADDITIONAL_PRICE: additionalPrice,
    DISCOUNT_INPUT: createDiscountInput({ config }),
    DISCOUNT_LABEL: createAppliedDiscountSection({ config, hideOldPrice: true })
  });
}

export function prepareDiscountSection(params: { config: FormConfig }) {
  const { config } = params;
  const isDiscountCodeEntryEnabled = !!config.settings.enableDiscountCodeEntry;
  if (!isDiscountCodeEntryEnabled) return '';

  const isDiscountCodeApplied = getIsDiscountCodeApplied(config);
  if (isDiscountCodeApplied) return createAppliedDiscountSection({ config });
  return createDiscountInput({ config });
}

export function createDiscountInput(params: { config: FormConfig }) {
  const { config } = params;
  const { $t } = useI18n(config.general.localization);
  const isDiscountCodeEntryEnabled = !!config.settings.enableDiscountCodeEntry;
  if (isDiscountCodeEntryEnabled) return template(discountInputElement, {
    TOGGLE_TEXT: $t('form.discount.iHaveCode'),
    INPUT_PLACEHOLDER: $t('form.discount.inputPlaceholder'),
    CANCEL_TEXT: $t('common.cancel'),
  });
  return '';
}

export function getDiscountInfo(params: { config: FormConfig, discountObject?: FormPaymentData['discount'], isTrialTransaction?: boolean, isTrialUsed?: boolean }) {
  const isPanelEditMode = import.meta.env.VITE_CONSOLE;
  const {
    config,
    discountObject,
    isTrialTransaction = true,
    isTrialUsed = false,
  } = params;
  const { $t } = useI18n(config.general.localization);
  const info = {
    discountCode: '',
    discountText: '',
    oldPrice: '',
  }
  const discount = discountObject || config.paymentData?.discount;
  if (!discount?.code || isPanelEditMode) return info;

  const { isFreeTrial, isPaidTrial } = getPackageTypeConditions(config);
  const isTrialDiscountAllowed = !!discount?.allowTrial;
  const isDiscountAfterTrial = (isFreeTrial && !isTrialUsed && isTrialTransaction) || (isPaidTrial && !isTrialDiscountAllowed && isTrialTransaction && !isTrialUsed);
  const originalPrice = discount?.originalPrice;
  const currency = config.packageInfo?.currency || 'USD';
  const originalPriceInfo = originalPrice ? `${originalPrice} ${currency}` : '';
  const discountAmountInfo = discount.type === "rate" ? `${discount.rate || 0}%` : `${discount.amount || 0} ${currency}`;
  const discountTextKey = isDiscountAfterTrial ? 'form.discount.discountInfoAfterTrial' : 'form.discount.discountInfo';

  info.discountCode = discount.code;
  info.discountText = $t(discountTextKey, { discount: discountAmountInfo });
  info.oldPrice = isDiscountAfterTrial ? '' : originalPriceInfo;

  return info;
}

export function createAppliedDiscountSection(params: { config: FormConfig, hideOldPrice?: boolean }) {
  const { config, hideOldPrice } = params || {};
  const isDiscountCodeEntryEnabled = !!config.settings.enableDiscountCodeEntry;
  const isTrialUsed = config?.paymentData?.subscriberStatuses?.isTrialUseBefore || false;
  const isDiscountCodeApplied = getIsDiscountCodeApplied(config);
  const { discountCode, discountText, oldPrice } = getDiscountInfo({ config, isTrialUsed });

  if (isDiscountCodeEntryEnabled && isDiscountCodeApplied) return template(appliedDiscountSection, {
    DISCOUNT_CODE: discountCode,
    DISCOUNT_AMOUNT: discountText,
    OLD_PRICE: hideOldPrice ? '' : oldPrice,
  });
  return '';
}
