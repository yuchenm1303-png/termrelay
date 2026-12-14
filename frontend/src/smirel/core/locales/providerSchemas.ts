// Localized text for api/paymentProviderSchemas.ts; only entries whose source
// text is Chinese. Keyed by provider, then field key.
export default {
  zh: {
    easypay: {
      hint: 'EasyPay / ZPay 聚合支付，单一商户接入支付宝、微信、QQ 等。',
      fields: {
        pid: {
          label: '商户 ID (PID)',
          description: 'EasyPay/ZPay 商户 PID',
        },
        pkey: {
          label: '商户密钥 (PKey)',
          description: 'EasyPay/ZPay 商户密钥',
        },
        apiBase: {
          label: 'API 基础地址',
          description: 'EasyPay/ZPay 接口地址（不需要包含 /submit.php 等子路径）',
        },
        notifyUrl: {
          label: '异步通知地址',
          description: '订单回调 URL',
        },
        returnUrl: {
          label: '同步返回地址',
          description: '支付完成后跳转 URL',
        },
        cid: {
          label: '聚合支付渠道 ID (CID)',
          description: '聚合场景下子渠道 ID（可留空）',
        },
        cidAlipay: {
          label: '支付宝 CID',
          description: '单独指定支付宝子渠道 ID',
        },
        cidWxpay: {
          label: '微信 CID',
          description: '单独指定微信子渠道 ID',
        },
      },
    },
    alipay: {
      name: '支付宝官方',
      hint: '支付宝开放平台官方通道，支持当面付、WAP。',
      fields: {
        appId: {
          description: '支付宝开放平台 AppID',
        },
        privateKey: {
          label: '应用私钥',
          description: 'RSA2 私钥（PKCS#8 或 PKCS#1 均可，后端自动转换）',
        },
        publicKey: {
          label: '支付宝公钥',
          description: '支付宝开放平台→应用公钥 对应的支付宝公钥',
        },
        alipayPublicKey: {
          label: '支付宝公钥（备选）',
          description: '与 publicKey 二选一；公钥值变化时可填这里覆盖',
        },
        notifyUrl: {
          label: '异步通知地址',
          description: '订单回调 URL（不填时使用系统默认）',
        },
        returnUrl: {
          label: '同步返回地址',
          description: '支付完成后跳转 URL',
        },
      },
    },
    wxpay: {
      name: '微信支付官方',
      hint: '微信支付 V3 通道，使用公钥验证模式（pubkey verifier），不支持平台证书。',
      fields: {
        appId: {
          label: 'AppID（公众号/小程序）',
          description: '微信公众号/小程序 AppID',
        },
        mpAppId: {
          label: 'JSAPI 公众号 AppID（可选）',
          description: 'JSAPI 内调起支付时使用的公众号 AppID，不填时使用 appId',
        },
        mchId: {
          label: '商户号 (MchID)',
          description: '微信支付商户号',
        },
        privateKey: {
          label: '商户 API 私钥',
          description: '商户 API 证书私钥',
        },
        apiV3Key: {
          label: 'APIv3 密钥 (32 字符)',
          description: '商户平台 APIv3 密钥，必须 32 字符',
        },
        certSerial: {
          label: '商户证书序列号',
          description: '商户 API 证书序列号',
        },
        publicKey: {
          label: '微信支付公钥',
          description: '微信支付公钥（pubkey 验证模式，2024-10 后新商户必须）',
        },
        publicKeyId: {
          label: '公钥 ID',
          description: '微信支付公钥 ID',
        },
        notifyUrl: {
          label: '异步通知地址',
          description: '订单回调 URL',
        },
        h5AppName: {
          label: 'H5 应用名',
          description: 'H5 调起时显示的应用名',
        },
        h5AppUrl: {
          label: 'H5 应用 URL',
          description: 'H5 调起时的应用 URL',
        },
      },
    },
    stripe: {
      hint: 'Stripe 卡支付 + Link 一键支付，前端通过 Stripe.js 渲染 Elements。',
      fields: {
        secretKey: {
          description: 'Stripe 平台 Secret Key（建议 sk_live_/sk_test_）',
          placeholder: 'sk_live_xxx 或 sk_test_xxx',
        },
        publishableKey: {
          description: '前端加载 Stripe.js 时需要；不填时 Stripe 通道不可在前端发起',
          placeholder: 'pk_live_xxx 或 pk_test_xxx',
        },
        webhookSecret: {
          label: 'Webhook 签名密钥',
        },
        currency: {
          label: '结算币种',
          description: '3 位 ISO 4217 小写币种代码',
        },
      },
    },
    airwallex: {
      hint: 'Airwallex 全球收单，前端通过 Airwallex Drop-in 渲染支付组件。',
      fields: {
        clientId: {
          description: 'Airwallex 平台 Client ID',
        },
        apiKey: {
          description: 'Airwallex 平台 API Key',
        },
        webhookSecret: {
          label: 'Webhook 签名密钥',
          description: 'Airwallex Webhook 签名密钥',
        },
        apiBase: {
          label: 'API 基础地址',
          description: '生产/沙盒环境 API Base',
          placeholder: 'https://api.airwallex.com 或 https://api-demo.airwallex.com',
        },
        accountId: {
          description: '子账户 ID（多账户场景）',
        },
        currency: {
          label: '结算币种',
          description: '3 位 ISO 4217 小写币种代码',
        },
        countryCode: {
          label: '国家/地区代码',
          description: 'Airwallex 收银台国家/地区代码',
        },
        descriptor: {
          label: '账单描述',
          description: '账单对账单上的描述',
        },
      },
    },
  },
  en: {
    easypay: {
      hint: 'EasyPay / ZPay aggregated payments: one merchant account for Alipay, WeChat Pay, QQ Pay and more.',
      fields: {
        pid: {
          label: 'Merchant ID (PID)',
          description: 'EasyPay/ZPay merchant PID',
        },
        pkey: {
          label: 'Merchant key (PKey)',
          description: 'EasyPay/ZPay merchant key',
        },
        apiBase: {
          label: 'API base URL',
          description: 'EasyPay/ZPay API URL (without sub-paths such as /submit.php)',
        },
        notifyUrl: {
          label: 'Async notify URL',
          description: 'Order callback URL',
        },
        returnUrl: {
          label: 'Return URL',
          description: 'Where to send users after payment',
        },
        cid: {
          label: 'Aggregated channel ID (CID)',
          description: 'Sub-channel ID for aggregated payments (optional)',
        },
        cidAlipay: {
          label: 'Alipay CID',
          description: 'Dedicated Alipay sub-channel ID',
        },
        cidWxpay: {
          label: 'WeChat Pay CID',
          description: 'Dedicated WeChat Pay sub-channel ID',
        },
      },
    },
    alipay: {
      name: 'Alipay (official)',
      hint: 'Official Alipay Open Platform channel, supporting in-person and WAP payments.',
      fields: {
        appId: {
          description: 'Alipay Open Platform AppID',
        },
        privateKey: {
          label: 'App private key',
          description: 'RSA2 private key (PKCS#8 or PKCS#1; converted automatically by the backend)',
        },
        publicKey: {
          label: 'Alipay public key',
          description: 'The Alipay public key matching your app public key on the Alipay Open Platform',
        },
        alipayPublicKey: {
          label: 'Alipay public key (alternate)',
          description: 'Use instead of publicKey; fill this in to override when the key changes',
        },
        notifyUrl: {
          label: 'Async notify URL',
          description: 'Order callback URL (system default if empty)',
        },
        returnUrl: {
          label: 'Return URL',
          description: 'Where to send users after payment',
        },
      },
    },
    wxpay: {
      name: 'WeChat Pay (official)',
      hint: 'WeChat Pay V3 channel using public-key verification (pubkey verifier); platform certificates aren’t supported.',
      fields: {
        appId: {
          label: 'AppID (Official Account / Mini Program)',
          description: 'WeChat Official Account or Mini Program AppID',
        },
        mpAppId: {
          label: 'JSAPI Official Account AppID (optional)',
          description: 'Official Account AppID used for JSAPI payments; defaults to appId',
        },
        mchId: {
          label: 'Merchant ID (MchID)',
          description: 'WeChat Pay merchant ID',
        },
        privateKey: {
          label: 'Merchant API private key',
          description: 'Merchant API certificate private key',
        },
        apiV3Key: {
          label: 'APIv3 key (32 characters)',
          description: 'Merchant platform APIv3 key; must be 32 characters',
        },
        certSerial: {
          label: 'Merchant certificate serial',
          description: 'Merchant API certificate serial number',
        },
        publicKey: {
          label: 'WeChat Pay public key',
          description: 'WeChat Pay public key (pubkey verification; required for merchants onboarded after 2024-10)',
        },
        publicKeyId: {
          label: 'Public key ID',
          description: 'WeChat Pay public key ID',
        },
        notifyUrl: {
          label: 'Async notify URL',
          description: 'Order callback URL',
        },
        h5AppName: {
          label: 'H5 app name',
          description: 'App name shown when launching H5 payments',
        },
        h5AppUrl: {
          label: 'H5 app URL',
          description: 'App URL used when launching H5 payments',
        },
      },
    },
    stripe: {
      hint: 'Stripe card payments plus Link one-click checkout; the frontend renders Elements with Stripe.js.',
      fields: {
        secretKey: {
          description: 'Stripe secret key (sk_live_/sk_test_ recommended)',
          placeholder: 'sk_live_xxx or sk_test_xxx',
        },
        publishableKey: {
          description: 'Needed to load Stripe.js on the frontend; without it, Stripe can’t be started from the frontend',
          placeholder: 'pk_live_xxx or pk_test_xxx',
        },
        webhookSecret: {
          label: 'Webhook signing secret',
        },
        currency: {
          label: 'Settlement currency',
          description: '3-letter lowercase ISO 4217 currency code',
        },
      },
    },
    airwallex: {
      hint: 'Airwallex global acquiring; the frontend renders the Airwallex Drop-in component.',
      fields: {
        clientId: {
          description: 'Airwallex client ID',
        },
        apiKey: {
          description: 'Airwallex API key',
        },
        webhookSecret: {
          label: 'Webhook signing secret',
          description: 'Airwallex webhook signing secret',
        },
        apiBase: {
          label: 'API base URL',
          description: 'Production or sandbox API base',
          placeholder: 'https://api.airwallex.com or https://api-demo.airwallex.com',
        },
        accountId: {
          description: 'Sub-account ID (multi-account setups)',
        },
        currency: {
          label: 'Settlement currency',
          description: '3-letter lowercase ISO 4217 currency code',
        },
        countryCode: {
          label: 'Country/region code',
          description: 'Country/region code for the Airwallex checkout',
        },
        descriptor: {
          label: 'Statement descriptor',
          description: 'Description shown on the customer’s statement',
        },
      },
    },
  },
}
