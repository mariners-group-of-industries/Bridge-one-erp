import { removeStockCheckItem } from "@/features/rtm/server/stock-check.service";
import { removeId } from "@/features/rtm/server/routes";

export const DELETE = removeId((actor, id) => removeStockCheckItem(actor, id));
