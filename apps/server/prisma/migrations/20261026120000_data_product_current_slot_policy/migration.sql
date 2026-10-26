-- 新策略只用于今后的商品；保留全部旧标签和历史记录，不重写购买承诺。
ALTER TYPE "DataProductUpdatePolicy" ADD VALUE 'CURRENT_SLOT';
