package uz.navbat.app;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONException;

/**
 * Google Play Billing for the Navbat Pro subscription (Play Billing Library 8).
 *
 * The app only starts purchases and reports their tokens; the server verifies every token
 * with the Play Developer API and acknowledges it, so nothing here grants Pro by itself.
 *
 *   getProducts({ productIds })                       -> { products: [...] }
 *   purchase({ productId, offerToken, accountId, oldPurchaseToken? }) -> { purchases: [...] }
 *   restore()                                          -> { purchases: [...] }
 */
@CapacitorPlugin(name = "NavbatBilling")
public class BillingPlugin extends Plugin implements PurchasesUpdatedListener {

    private BillingClient client;
    private final Map<String, ProductDetails> details = new HashMap<>();
    /** The purchase() call waiting for Play's result; only one purchase flow runs at a time. */
    @Nullable private PluginCall pendingPurchase;

    @Override
    public void load() {
        client = BillingClient.newBuilder(getContext())
            .setListener(this)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .enableAutoServiceReconnection()
            .build();
    }

    private interface Ready { void run(); }

    /** Connects if needed, then runs the action; rejects the call when Play is unavailable. */
    private void whenReady(PluginCall call, Ready action) {
        if (client.isReady()) {
            action.run();
            return;
        }
        client.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(@NonNull BillingResult result) {
                if (result.getResponseCode() == BillingClient.BillingResponseCode.OK) action.run();
                else call.reject(result.getDebugMessage(), code(result.getResponseCode()));
            }

            @Override
            public void onBillingServiceDisconnected() {
                // enableAutoServiceReconnection() retries on the next request.
            }
        });
    }

    @PluginMethod
    public void getProducts(PluginCall call) {
        JSArray ids = call.getArray("productIds");
        if (ids == null || ids.length() == 0) {
            call.reject("productIds is required", "INVALID");
            return;
        }
        List<QueryProductDetailsParams.Product> list = new ArrayList<>();
        try {
            for (int i = 0; i < ids.length(); i++) {
                list.add(QueryProductDetailsParams.Product.newBuilder()
                    .setProductId(ids.getString(i))
                    .setProductType(BillingClient.ProductType.SUBS)
                    .build());
            }
        } catch (JSONException e) {
            call.reject("productIds must be strings", "INVALID");
            return;
        }
        QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder().setProductList(list).build();
        whenReady(call, () -> client.queryProductDetailsAsync(params, (result, found) -> {
            if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                call.reject(result.getDebugMessage(), code(result.getResponseCode()));
                return;
            }
            JSArray products = new JSArray();
            for (ProductDetails pd : found.getProductDetailsList()) {
                details.put(pd.getProductId(), pd);
                JSObject p = new JSObject();
                p.put("productId", pd.getProductId());
                p.put("title", pd.getName());
                JSArray offers = new JSArray();
                List<ProductDetails.SubscriptionOfferDetails> subOffers = pd.getSubscriptionOfferDetails();
                if (subOffers != null) {
                    for (ProductDetails.SubscriptionOfferDetails o : subOffers) {
                        JSObject offer = new JSObject();
                        offer.put("basePlanId", o.getBasePlanId());
                        offer.put("offerId", o.getOfferId());
                        offer.put("offerToken", o.getOfferToken());
                        JSArray phases = new JSArray();
                        for (ProductDetails.PricingPhase ph : o.getPricingPhases().getPricingPhaseList()) {
                            JSObject phase = new JSObject();
                            phase.put("price", ph.getFormattedPrice());
                            phase.put("priceMicros", ph.getPriceAmountMicros());
                            phase.put("currency", ph.getPriceCurrencyCode());
                            phase.put("period", ph.getBillingPeriod());
                            phase.put("cycles", ph.getBillingCycleCount());
                            phases.put(phase);
                        }
                        offer.put("phases", phases);
                        offers.put(offer);
                    }
                }
                p.put("offers", offers);
                products.put(p);
            }
            JSObject ret = new JSObject();
            ret.put("products", products);
            call.resolve(ret);
        }));
    }

    @PluginMethod
    public void purchase(PluginCall call) {
        String productId = call.getString("productId");
        String offerToken = call.getString("offerToken");
        String accountId = call.getString("accountId");
        String oldToken = call.getString("oldPurchaseToken");
        ProductDetails pd = productId == null ? null : details.get(productId);
        if (pd == null || offerToken == null) {
            call.reject("Load products first", "INVALID");
            return;
        }
        if (pendingPurchase != null) {
            call.reject("A purchase is already in progress", "BUSY");
            return;
        }
        whenReady(call, () -> {
            List<BillingFlowParams.ProductDetailsParams> items = new ArrayList<>();
            items.add(BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(pd).setOfferToken(offerToken).build());
            BillingFlowParams.Builder flow = BillingFlowParams.newBuilder().setProductDetailsParamsList(items);
            // Ties the purchase to the shop, so the server can refuse a token reported by another account.
            if (accountId != null) flow.setObfuscatedAccountId(accountId);
            if (oldToken != null) {
                flow.setSubscriptionUpdateParams(BillingFlowParams.SubscriptionUpdateParams.newBuilder()
                    .setOldPurchaseToken(oldToken)
                    .setSubscriptionReplacementMode(BillingFlowParams.SubscriptionUpdateParams.ReplacementMode.WITH_TIME_PRORATION)
                    .build());
            }
            pendingPurchase = call;
            BillingResult r = client.launchBillingFlow(getActivity(), flow.build());
            if (r.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                pendingPurchase = null;
                call.reject(r.getDebugMessage(), code(r.getResponseCode()));
            }
        });
    }

    @Override
    public void onPurchasesUpdated(@NonNull BillingResult result, @Nullable List<Purchase> purchases) {
        PluginCall call = pendingPurchase;
        pendingPurchase = null;
        if (call == null) return;
        int rc = result.getResponseCode();
        if (rc == BillingClient.BillingResponseCode.OK && purchases != null) {
            JSObject ret = new JSObject();
            ret.put("purchases", toJs(purchases));
            call.resolve(ret);
        } else {
            call.reject(result.getDebugMessage(), code(rc));
        }
    }

    @PluginMethod
    public void restore(PluginCall call) {
        QueryPurchasesParams params = QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.SUBS).build();
        whenReady(call, () -> client.queryPurchasesAsync(params, (result, purchases) -> {
            if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                call.reject(result.getDebugMessage(), code(result.getResponseCode()));
                return;
            }
            JSObject ret = new JSObject();
            ret.put("purchases", toJs(purchases));
            call.resolve(ret);
        }));
    }

    private JSArray toJs(List<Purchase> purchases) {
        JSArray out = new JSArray();
        for (Purchase p : purchases) {
            JSObject o = new JSObject();
            o.put("purchaseToken", p.getPurchaseToken());
            o.put("orderId", p.getOrderId());
            o.put("products", new JSArray(p.getProducts()));
            o.put("state", p.getPurchaseState() == Purchase.PurchaseState.PURCHASED ? "PURCHASED" : p.getPurchaseState() == Purchase.PurchaseState.PENDING ? "PENDING" : "UNSPECIFIED");
            o.put("acknowledged", p.isAcknowledged());
            o.put("autoRenewing", p.isAutoRenewing());
            if (p.getAccountIdentifiers() != null) o.put("accountId", p.getAccountIdentifiers().getObfuscatedAccountId());
            out.put(o);
        }
        return out;
    }

    /** Stable error codes for the web side. */
    private static String code(int responseCode) {
        switch (responseCode) {
            case BillingClient.BillingResponseCode.USER_CANCELED: return "CANCELLED";
            case BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED: return "ALREADY_OWNED";
            case BillingClient.BillingResponseCode.BILLING_UNAVAILABLE:
            case BillingClient.BillingResponseCode.SERVICE_UNAVAILABLE:
            case BillingClient.BillingResponseCode.SERVICE_DISCONNECTED: return "UNAVAILABLE";
            case BillingClient.BillingResponseCode.ITEM_UNAVAILABLE: return "ITEM_UNAVAILABLE";
            case BillingClient.BillingResponseCode.NETWORK_ERROR: return "NETWORK";
            default: return "ERROR_" + responseCode;
        }
    }
}
