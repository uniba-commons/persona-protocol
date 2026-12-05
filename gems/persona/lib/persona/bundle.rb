module Persona
  # Bundles (docs/spec P-26..P-32): a person's declaration that two of their
  # personas may be treated as one person, within a scope and until withdrawn.
  # A bundle moves nothing. Declaring one goes through the claim table
  # (AccountLink.perform with confirm_bundle:); the moves here are the rest:
  # resolve, withdraw and list.
  #
  # The scope is the application's. The kit stores it and hands it back to the
  # application's `covers` callable; it never reads it.
  #
  # Bundles extend the AccountLink storage port with an optional half. Ask
  # Bundle.supported?(store) before offering them; a store without it offers
  # merge only in the row 5 preview. The optional methods are:
  #
  #   put_bundle!(a, b, scope:, until_at:)   create the bundle between a and b,
  #                                          or replace the scope and expiry of
  #                                          the one that exists (order does
  #                                          not matter)
  #   bundle_between(a, b)                   -> { scope:, until_at: } | nil
  #   bundles_for(user)                      -> [Entry]
  #   remove_bundle!(user, id:)              -> boolean; false also when the
  #                                          bundle belongs to others (P-30)
  #
  # until_at is epoch seconds or nil.
  module Bundle
    STORE_METHODS = %i[put_bundle! bundle_between bundles_for remove_bundle!].freeze

    # One bundle as seen from one of its personas. id is opaque and stable,
    # and is not a credential.
    Entry = Struct.new(:id, :other, :scope, :until_at, keyword_init: true)

    Withdrawal = Struct.new(:withdrawn, :code, keyword_init: true)

    module_function

    def supported?(store)
      STORE_METHODS.all? { |m| store.respond_to?(m) }
    end

    def require_store!(store)
      return store if supported?(store)

      missing = STORE_METHODS.reject { |m| store.respond_to?(m) }
      raise ConfigurationError, "this store does not implement the bundle port (missing: #{missing.join(', ')}). " \
                                'Call Persona::Bundle.supported?(store) before offering bundles.'
    end

    # P-31: resolve at decision time. Do not store the answer: a copy outlives
    # a withdrawal.
    def one_person?(a:, b:, context:, covers:, now: Time.now.to_i,
                    store: Persona.config.account_link_store)
      return true if a.id == b.id

      bundle = require_store!(store).bundle_between(a, b)
      return false if bundle.nil?
      return false if !bundle[:until_at].nil? && now >= bundle[:until_at]

      covers.call(bundle[:scope], context) ? true : false
    end

    # P-30: either persona withdraws, in one step, on a credentialed request.
    def withdraw(current_user:, id:, store: Persona.config.account_link_store)
      return Withdrawal.new(withdrawn: false, code: NOT_JOINED_CODE) if current_user.nil?

      if require_store!(store).remove_bundle!(current_user, id: id)
        Withdrawal.new(withdrawn: true, code: nil)
      else
        Withdrawal.new(withdrawn: false, code: BUNDLE_NOT_FOUND_CODE)
      end
    end

    # The persona's own bundles. Another persona's bundles are never listed.
    def list(current_user:, store: Persona.config.account_link_store)
      return [] if current_user.nil?

      require_store!(store).bundles_for(current_user)
    end
  end
end
