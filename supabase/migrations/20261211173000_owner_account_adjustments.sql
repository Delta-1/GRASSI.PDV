-- Owner corrections are credits without cash receipts. Never inflate amount_paid.
alter table public.sales add column if not exists debt_written_off numeric(14,2) not null default 0 check(debt_written_off>=0);
alter table public.sale_reversals add column if not exists debt_writeoff_reversed numeric(14,2) not null default 0;

create or replace function grassi_private.verify_owner_password(p_business_id uuid,p_password text)
returns boolean language plpgsql security definer set search_path='' as $$
declare a grassi_private.supervisor_attempts%rowtype; hash text;
begin
 if not exists(select 1 from public.memberships where business_id=p_business_id and user_id=auth.uid() and active and role::text='admin') then raise exception 'Solo el administrador puede corregir saldos'; end if;
 insert into grassi_private.supervisor_attempts(business_id,user_id) values(p_business_id,auth.uid()) on conflict do nothing;
 select * into a from grassi_private.supervisor_attempts where business_id=p_business_id and user_id=auth.uid() for update;
 if a.locked_until>now() then return false; end if;
 select encrypted_password into hash from auth.users where id=auth.uid();
 if p_password is null or length(p_password)>128 or hash is null or extensions.crypt(p_password,hash) is distinct from hash then
  update grassi_private.supervisor_attempts set failures=case when a.locked_until is not null then 1 else a.failures+1 end,locked_until=case when a.locked_until is null and a.failures+1>=5 then now()+interval '10 minutes' else null end where business_id=p_business_id and user_id=auth.uid();
  return false;
 end if;
 update grassi_private.supervisor_attempts set failures=0,locked_until=null where business_id=p_business_id and user_id=auth.uid();
 return true;
end $$;
revoke all on function grassi_private.verify_owner_password(uuid,text) from public,anon,authenticated;

create or replace function public.admin_adjust_client_balance(p_business_id uuid,p_client_id uuid,p_target_debt numeric,p_expected_balance numeric,p_reason text,p_password text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.clients%rowtype; s public.sales%rowtype; prev public.client_ledger%rowtype;
 credit_value numeric(14,2); left_value numeric(14,2); allocation numeric(14,2); paid numeric(14,2); remaining numeric(14,2); actor_name text;
begin
 if not grassi_private.verify_owner_password(p_business_id,p_password) then return jsonb_build_object('error','Contraseña del propietario incorrecta o temporalmente bloqueada'); end if;
 if p_request_id is null or p_target_debt is null or p_target_debt<0 or p_target_debt<>round(p_target_debt,2) or nullif(trim(p_reason),'') is null or length(p_reason)>240 then raise exception 'Revise el saldo final y el motivo'; end if;
 -- Same lock order as collection and sale editing: sales first, then client.
 perform id from public.sales where business_id=p_business_id and client_id=p_client_id order by id for update;
 select * into c from public.clients where business_id=p_business_id and id=p_client_id for update;
 if not found then raise exception 'Cliente no encontrado'; end if;
 select * into prev from public.client_ledger where id=p_request_id;
 if found then
  if prev.business_id<>p_business_id or prev.client_id<>p_client_id or prev.reference is distinct from 'ADMIN-ADJUST-'||p_request_id::text or prev.description is distinct from 'Corrección administrativa — '||trim(p_reason)||' — saldo final Bs '||p_target_debt::text then raise exception 'request already used'; end if;
  return jsonb_build_object('movementId',prev.id,'clientBalance',c.balance,'replayed',true);
 end if;
 if c.balance is distinct from p_expected_balance then raise exception 'El saldo cambió. Actualice la cuenta antes de corregir'; end if;
 if c.balance>=0 or p_target_debt>=-c.balance then raise exception 'El saldo final debe ser menor que la deuda actual'; end if;
 credit_value=-c.balance-p_target_debt;left_value=credit_value;
 -- Apply first to debt with no purchase attached, then oldest pending purchases.
 select coalesce(sum(greatest(0,total-returned_total-amount_paid+refunded_total-debt_written_off)),0) into remaining from public.sales where business_id=p_business_id and client_id=p_client_id and kind='Venta' and payment_method='Cuenta cliente' and not is_deleted and status not in ('cancelled','returned');
 left_value=greatest(0,left_value-greatest(0,-c.balance-remaining));
 for s in select * from public.sales where business_id=p_business_id and client_id=p_client_id and kind='Venta' and payment_method='Cuenta cliente' and not is_deleted and status not in ('cancelled','returned') order by created_at,id loop
  exit when left_value<=0;
  select greatest(s.amount_paid,coalesce(sum(amount),0)) into paid from public.client_ledger where business_id=p_business_id and sale_id=s.id and kind='credit' and payment_method is not null;
  allocation=least(left_value,greatest(0,s.total-s.returned_total-paid+s.refunded_total-s.debt_written_off));
  if allocation>0 then
   update public.sales set debt_written_off=debt_written_off+allocation,status=case when paid-s.refunded_total+s.debt_written_off+allocation>=s.total-s.returned_total then 'completed' else 'partial' end where id=s.id;
   left_value=left_value-allocation;
  end if;
 end loop;
 insert into public.client_ledger(id,business_id,client_id,kind,amount,description,effective_at,reference,created_by)
 values(p_request_id,p_business_id,p_client_id,'credit',credit_value,'Corrección administrativa — '||trim(p_reason)||' — saldo final Bs '||p_target_debt::text,now(),'ADMIN-ADJUST-'||p_request_id::text,auth.uid());
 update public.clients set balance=-p_target_debt,updated_at=now() where id=p_client_id;
 select display_name into actor_name from public.memberships where business_id=p_business_id and user_id=auth.uid();
 insert into public.audit_logs(business_id,user_id,user_name,user_role,module,action,details,level,channel)
 values(p_business_id,auth.uid(),actor_name,'admin','Clientes','Corrección administrativa de deuda',p_client_id::text||' — antes: '||c.balance||'; crédito: '||credit_value||'; saldo final: '||(-p_target_debt)||'; motivo: '||trim(p_reason),'success','app');
 return jsonb_build_object('movementId',p_request_id,'clientBalance',-p_target_debt,'amount',credit_value);
end $$;
revoke all on function public.admin_adjust_client_balance(uuid,uuid,numeric,numeric,text,text,uuid) from public,anon;
grant execute on function public.admin_adjust_client_balance(uuid,uuid,numeric,numeric,text,text,uuid) to authenticated;

-- Preserve the deployed RPC implementations and their existing grants.
do $migration$
declare definition text; old text; new text;
begin
 definition=pg_get_functiondef('grassi_private.collect_account_payment(uuid,uuid,uuid,numeric,text,text,uuid)'::regprocedure);
 if position('sale.debt_written_off' in definition)>0 then return; end if;
 definition=replace(definition,'sale.total-sale.returned_total-paid+sale.refunded_total','sale.total-sale.returned_total-paid+sale.refunded_total-sale.debt_written_off');
 definition=replace(definition,'paid+p_amount-sale.refunded_total>=total-returned_total','paid+p_amount-sale.refunded_total+sale.debt_written_off>=total-returned_total');
 execute definition;
 definition=pg_get_functiondef('public.update_sale(uuid,uuid,uuid,jsonb,text)'::regprocedure);
 definition=replace(definition,"if old_sale.kind<>'Venta'",E'if old_sale.debt_written_off>0 then raise exception ''Esta venta tiene una corrección administrativa. Puede cancelarla, pero no editarla''; end if;\n  if old_sale.kind<>''Venta''');
 execute definition;
 definition=pg_get_functiondef('public.normalize_sale_payment_state()'::regprocedure);
 definition=replace(definition,'new.amount_paid-new.refunded_total>=new.total-new.returned_total','new.amount_paid-new.refunded_total+new.debt_written_off>=new.total-new.returned_total');
 execute definition;
 definition=pg_get_functiondef('public.record_sale_payment(uuid,uuid,numeric,text,timestamptz,text,text)'::regprocedure);
 definition=replace(definition,'target_sale.total-target_sale.amount_paid','target_sale.total-target_sale.amount_paid-target_sale.debt_written_off');
 definition=replace(definition,'target_sale.total-paid_value','target_sale.total-paid_value-target_sale.debt_written_off');
 execute definition;
 definition=pg_get_functiondef('grassi_private.reverse_sale(uuid,uuid,text,jsonb,text,text,uuid,text)'::regprocedure);
 -- Keep supervisor authorization for employees. Admin may use their own login password.
 old='if p_pin is null or length(p_pin)>64 or extensions.crypt(p_pin,expected_hash) is distinct from expected_hash then';
 new='if p_pin is null or length(p_pin)>128 or (extensions.crypt(p_pin,expected_hash) is distinct from expected_hash and not (member.role::text=''admin'' and exists(select 1 from auth.users u where u.id=auth.uid() and extensions.crypt(p_pin,u.encrypted_password)=u.encrypted_password))) then';
 if position(old in definition)=0 then raise exception 'Expected supervisor verification not found'; end if;
 definition=replace(definition,old,new);
 definition=replace(definition,'net_value numeric(14,2);','net_value numeric(14,2); writeoff_reversed numeric(14,2)=0;');
 definition=replace(definition,'refund_value=greatest(0,paid_value-sale.refunded_total-net_value);',E'refund_value=greatest(0,paid_value-sale.refunded_total-net_value);\n if sale.payment_method=''Cuenta cliente'' then writeoff_reversed=least(sale.debt_written_off,greatest(0,value_total-refund_value-greatest(0,sale.total-sale.returned_total-paid_value+sale.refunded_total-sale.debt_written_off))); end if;');
 definition=replace(definition,"then value_total-refund_value else 0 end","then value_total-refund_value-writeoff_reversed else 0 end");
 definition=replace(definition,"if sale.payment_method='Cuenta cliente' and value_total>0 then","if sale.payment_method='Cuenta cliente' and value_total-writeoff_reversed>0 then");
 definition=replace(definition,"sale.client_id,'credit',value_total,","sale.client_id,'credit',value_total-writeoff_reversed,");
 definition=replace(definition,'set returned_total=returned_total+value_total,','set debt_written_off=debt_written_off-writeoff_reversed,returned_total=returned_total+value_total,');
 definition=replace(definition,'paid_value-sale.refunded_total-refund_value>=net_value','paid_value-sale.refunded_total-refund_value+sale.debt_written_off-writeoff_reversed>=net_value');
 definition=replace(definition,'items,item_request,actor_id,actor_name)','items,item_request,actor_id,actor_name,debt_writeoff_reversed)');
 definition=replace(definition,'returned_items,p_items,auth.uid(),member.display_name)','returned_items,p_items,auth.uid(),member.display_name,writeoff_reversed)');
 execute definition;
end $migration$;
notify pgrst,'reload schema';
