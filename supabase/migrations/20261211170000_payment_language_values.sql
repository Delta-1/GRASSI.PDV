-- Display translations must never change database payment identifiers.
-- Accept cached Portuguese clients and persist the canonical method in cash.
do $migration$
declare definition text;
begin
 definition=pg_get_functiondef('grassi_private.collect_account_payment(uuid,uuid,uuid,numeric,text,text,uuid)'::regprocedure);
 if position('lower(trim(p_method))' in definition)=0 then
  definition=replace(definition,'begin',E'begin\n p_method=case lower(trim(p_method)) when ''dinheiro'' then ''Efectivo'' when ''efectivo'' then ''Efectivo'' when ''transferência'' then ''Transferencia'' when ''cartão'' then ''Tarjeta'' when ''cartão débito'' then ''Tarjeta débito'' when ''cartão crédito'' then ''Tarjeta crédito'' else trim(p_method) end;');
 end if;
 definition=replace(definition,'employee_name,sale_id)'||chr(10)||' values(p_request_id','employee_name,sale_id,payment_method)'||chr(10)||' values(p_request_id');
 definition=replace(definition,'member.display_name,p_sale_id) returning id into cash_id','member.display_name,p_sale_id,p_method) returning id into cash_id');
 execute definition;
 definition=pg_get_functiondef('grassi_private.reverse_sale(uuid,uuid,text,jsonb,text,text,uuid,text)'::regprocedure);
 if position('lower(trim(p_method))' in definition)=0 then
  definition=replace(definition,'begin',E'begin\n p_method=case lower(trim(p_method)) when ''dinheiro'' then ''Efectivo'' when ''efectivo'' then ''Efectivo'' when ''transferência'' then ''Transferencia'' when ''cartão'' then ''Tarjeta'' when ''cartão débito'' then ''Tarjeta débito'' when ''cartão crédito'' then ''Tarjeta crédito'' else trim(p_method) end;');
 end if;
 execute definition;
end $migration$;
