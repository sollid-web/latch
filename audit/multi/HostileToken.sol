// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Test only. Put over a real token's address on a FORK, to play an issuer upgrade that changes how
///         transfers behave. Its state lives far from the real token's storage.
contract HostileToken {
    struct S {
        mapping(address => uint256) bal;
        mapping(address => mapping(address => uint256)) allowed;
        uint256 feeBps; // the recipient gets this much less
        uint256 creditShort; // the recipient gets this many units less
        uint256 debitExtra; // the sender loses this many units more
    }

    function _s() private pure returns (S storage s) {
        bytes32 slot = keccak256("latch.audit.hostile.token");
        assembly {
            s.slot := slot
        }
    }

    function set(address a, uint256 v) external { _s().bal[a] = v; }
    function setAllowance(address a, address b, uint256 v) external { _s().allowed[a][b] = v; }
    function behave(uint256 feeBps, uint256 creditShort, uint256 debitExtra) external {
        S storage s = _s();
        (s.feeBps, s.creditShort, s.debitExtra) = (feeBps, creditShort, debitExtra);
    }
    function balanceOf(address a) external view returns (uint256) { return _s().bal[a]; }
    function allowance(address a, address b) external view returns (uint256) { return _s().allowed[a][b]; }
    function approve(address b, uint256 v) external returns (bool) { _s().allowed[msg.sender][b] = v; return true; }
    function transfer(address to, uint256 v) external returns (bool) { return _move(msg.sender, to, v); }
    function transferFrom(address from, address to, uint256 v) external returns (bool) {
        _s().allowed[from][msg.sender] -= v;
        return _move(from, to, v);
    }

    function _move(address from, address to, uint256 v) private returns (bool) {
        S storage s = _s();
        // A full withdrawal must stay possible: the extra debit never takes more than the sender has.
        uint256 debit = v + s.debitExtra;
        if (debit > s.bal[from]) debit = s.bal[from];
        require(debit >= v, "balance");
        s.bal[from] -= debit;
        uint256 credit = v - (v * s.feeBps) / 10_000;
        s.bal[to] += credit > s.creditShort ? credit - s.creditShort : 0;
        return true;
    }
}
