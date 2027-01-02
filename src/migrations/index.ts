import * as migration_20261216_034600_init from './20261216_034600_init';
import * as migration_20261216_194538_storefront_products from './20261216_194538_storefront_products';
import * as migration_20261216_210000_storefront_uploads from './20261216_210000_storefront_uploads';
import * as migration_20261217_000000_product_split from './20261217_000000_product_split';
import * as migration_20261221_000000_print_file_claim_token from './20261221_000000_print_file_claim_token';
import * as migration_20261222_000000_pending_uploads from './20261222_000000_pending_uploads';
import * as migration_20261223_000000_payments from './20261223_000000_payments';
import * as migration_20261224_000000_design_service_fee from './20261224_000000_design_service_fee';
import * as migration_20261225_000000_wave_foundation from './20261225_000000_wave_foundation';
import * as migration_20261226_000000_order_number_optional from './20261226_000000_order_number_optional';
import * as migration_20261227_000000_wave_payment_recording from './20261227_000000_wave_payment_recording';
import * as migration_20261228_000000_wave_status_sync from './20261228_000000_wave_status_sync';
import * as migration_20261229_000000_product_prices from './20261229_000000_product_prices';
import * as migration_20261230_000000_product_paper_finish from './20261230_000000_product_paper_finish';
import * as migration_20261230_000000_wave_send_email_default_false from './20261230_000000_wave_send_email_default_false';
import * as migration_20261231_000000_price_from_cursor from './20261231_000000_price_from_cursor';
import * as migration_20261231_000000_pricing_outside_ontario from './20261231_000000_pricing_outside_ontario';
import * as migration_20270101_000000_drop_sent_to_sinalite from './20270101_000000_drop_sent_to_sinalite';
import * as migration_20270102_000000_order_tracking from './20270102_000000_order_tracking';
import * as migration_20270103_000000_email_log from './20270103_000000_email_log';
import * as migration_20270104_000000_customer_email_verification from './20270104_000000_customer_email_verification';
import * as migration_20270105_000000_payment_event_status from './20270105_000000_payment_event_status';
import * as migration_20270106_000000_payment_event_audit from './20270106_000000_payment_event_audit';
import * as migration_20270104_000000_wave_invoice_number_claim from './20270104_000000_wave_invoice_number_claim';
import * as migration_20270105_000000_wave_invoice_claim_timestamp from './20270105_000000_wave_invoice_claim_timestamp';
import * as migration_20270106_000000_wave_payment_attempted_amount from './20270106_000000_wave_payment_attempted_amount';
import * as migration_20270107_000000_wave_payment_claim_timestamp from './20270107_000000_wave_payment_claim_timestamp';
import * as migration_20270108_000000_order_discount from './20270108_000000_order_discount';
import * as migration_20270109_000000_business_cards_markup from './20270109_000000_business_cards_markup';
import * as migration_20270110_000000_product_price_labels from './20270110_000000_product_price_labels';
import * as migration_20270111_000000_product_price_markup_and_search from './20270111_000000_product_price_markup_and_search';

export const migrations = [
  {
    up: migration_20261216_034600_init.up,
    down: migration_20261216_034600_init.down,
    name: '20261216_034600_init',
  },
  {
    up: migration_20261216_194538_storefront_products.up,
    down: migration_20261216_194538_storefront_products.down,
    name: '20261216_194538_storefront_products'
  },
  {
    up: migration_20261216_210000_storefront_uploads.up,
    down: migration_20261216_210000_storefront_uploads.down,
    name: '20261216_210000_storefront_uploads'
  },
  {
    up: migration_20261217_000000_product_split.up,
    down: migration_20261217_000000_product_split.down,
    name: '20261217_000000_product_split'
  },
  {
    up: migration_20261221_000000_print_file_claim_token.up,
    down: migration_20261221_000000_print_file_claim_token.down,
    name: '20261221_000000_print_file_claim_token'
  },
  {
    up: migration_20261222_000000_pending_uploads.up,
    down: migration_20261222_000000_pending_uploads.down,
    name: '20261222_000000_pending_uploads'
  },
  {
    up: migration_20261223_000000_payments.up,
    down: migration_20261223_000000_payments.down,
    name: '20261223_000000_payments'
  },
  {
    up: migration_20261224_000000_design_service_fee.up,
    down: migration_20261224_000000_design_service_fee.down,
    name: '20261224_000000_design_service_fee'
  },
  {
    up: migration_20261225_000000_wave_foundation.up,
    down: migration_20261225_000000_wave_foundation.down,
    name: '20261225_000000_wave_foundation'
  },
  {
    up: migration_20261226_000000_order_number_optional.up,
    down: migration_20261226_000000_order_number_optional.down,
    name: '20261226_000000_order_number_optional'
  },
  {
    up: migration_20261227_000000_wave_payment_recording.up,
    down: migration_20261227_000000_wave_payment_recording.down,
    name: '20261227_000000_wave_payment_recording'
  },
  {
    up: migration_20261228_000000_wave_status_sync.up,
    down: migration_20261228_000000_wave_status_sync.down,
    name: '20261228_000000_wave_status_sync'
  },
  {
    up: migration_20261229_000000_product_prices.up,
    down: migration_20261229_000000_product_prices.down,
    name: '20261229_000000_product_prices'
  },
  {
    up: migration_20261230_000000_product_paper_finish.up,
    down: migration_20261230_000000_product_paper_finish.down,
    name: '20261230_000000_product_paper_finish'
  },
  {
    up: migration_20261230_000000_wave_send_email_default_false.up,
    down: migration_20261230_000000_wave_send_email_default_false.down,
    name: '20261230_000000_wave_send_email_default_false'
  },
  {
    up: migration_20261231_000000_price_from_cursor.up,
    down: migration_20261231_000000_price_from_cursor.down,
    name: '20261231_000000_price_from_cursor'
  },
  {
    up: migration_20261231_000000_pricing_outside_ontario.up,
    down: migration_20261231_000000_pricing_outside_ontario.down,
    name: '20261231_000000_pricing_outside_ontario'
  },
  {
    up: migration_20270101_000000_drop_sent_to_sinalite.up,
    down: migration_20270101_000000_drop_sent_to_sinalite.down,
    name: '20270101_000000_drop_sent_to_sinalite'
  },
  {
    up: migration_20270102_000000_order_tracking.up,
    down: migration_20270102_000000_order_tracking.down,
    name: '20270102_000000_order_tracking'
  },
  {
    up: migration_20270103_000000_email_log.up,
    down: migration_20270103_000000_email_log.down,
    name: '20270103_000000_email_log'
  },
  {
    up: migration_20270104_000000_customer_email_verification.up,
    down: migration_20270104_000000_customer_email_verification.down,
    name: '20270104_000000_customer_email_verification'
  },
  {
    up: migration_20270105_000000_payment_event_status.up,
    down: migration_20270105_000000_payment_event_status.down,
    name: '20270105_000000_payment_event_status'
  },
  {
    up: migration_20270106_000000_payment_event_audit.up,
    down: migration_20270106_000000_payment_event_audit.down,
    name: '20270106_000000_payment_event_audit'
  },
  {
    up: migration_20270104_000000_wave_invoice_number_claim.up,
    down: migration_20270104_000000_wave_invoice_number_claim.down,
    name: '20270104_000000_wave_invoice_number_claim'
  },
  {
    up: migration_20270105_000000_wave_invoice_claim_timestamp.up,
    down: migration_20270105_000000_wave_invoice_claim_timestamp.down,
    name: '20270105_000000_wave_invoice_claim_timestamp'
  },
  {
    up: migration_20270106_000000_wave_payment_attempted_amount.up,
    down: migration_20270106_000000_wave_payment_attempted_amount.down,
    name: '20270106_000000_wave_payment_attempted_amount'
  },
  {
    up: migration_20270107_000000_wave_payment_claim_timestamp.up,
    down: migration_20270107_000000_wave_payment_claim_timestamp.down,
    name: '20270107_000000_wave_payment_claim_timestamp'
  },
  {
    up: migration_20270108_000000_order_discount.up,
    down: migration_20270108_000000_order_discount.down,
    name: '20270108_000000_order_discount'
  },
  {
    up: migration_20270109_000000_business_cards_markup.up,
    down: migration_20270109_000000_business_cards_markup.down,
    name: '20270109_000000_business_cards_markup'
  },
  {
    up: migration_20270110_000000_product_price_labels.up,
    down: migration_20270110_000000_product_price_labels.down,
    name: '20270110_000000_product_price_labels'
  },
  {
    up: migration_20270111_000000_product_price_markup_and_search.up,
    down: migration_20270111_000000_product_price_markup_and_search.down,
    name: '20270111_000000_product_price_markup_and_search'
  },
];
