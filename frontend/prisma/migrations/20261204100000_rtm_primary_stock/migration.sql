-- Distributor stock follows Sales: deliveries to a distributor add to its stock, its returns take it out.
ALTER TYPE "RtmStockSource" ADD VALUE 'PRIMARY';
ALTER TYPE "RtmStockSource" ADD VALUE 'PRIMARY_RETURN';
